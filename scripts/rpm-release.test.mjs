import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

const readText = async (path) =>
  (await readFile(join(root, path), "utf8")).replace(/\r\n/g, "\n");
const readJson = async (path) => JSON.parse(await readText(path));

const rpmConfig = await readJson("src-tauri/tauri.rpm.conf.json");
const linuxConfig = await readJson("src-tauri/tauri.linux.conf.json");
const baseConfig = await readJson("src-tauri/tauri.conf.json");
const workflow = await readText(join(".github", "workflows", "release-rpm.yml"));

test("the rpm is an overlay, so the upstream configs stay mergeable", () => {
  // The whole point of `tauri build --config src-tauri/tauri.rpm.conf.json` is
  // that tauri.conf.json and tauri.linux.conf.json are never edited here: a
  // merge of the original author's tree then stays clean. If one of them moves,
  // re-read the overlay against it instead of editing the upstream file.
  assert.deepEqual(baseConfig.bundle.targets, ["app", "dmg"]);
  assert.deepEqual(linuxConfig.bundle.targets, ["deb"]);
  assert.equal(
    linuxConfig.bundle.linux.rpm,
    undefined,
    "upstream gained an rpm section — fold the overlay into it deliberately",
  );
});

test("the rpm overlay bundles only the rpm and leaves updating to dnf", () => {
  assert.equal(rpmConfig.bundle.active, true);
  assert.deepEqual(rpmConfig.bundle.targets, ["rpm"]);
  // Tauri's updater cannot replace an rpm install, and the fork builds without
  // the updater public key, so no .sig / latest.json is produced either.
  assert.equal(rpmConfig.bundle.createUpdaterArtifacts, false);
});

test("the rpm ships the same payload as the upstream Linux deb", () => {
  // A new upstream resource that the overlay does not carry ships as a package
  // that fails at launch, which is the one failure mode an rpm fork must not
  // discover on the user's machine.
  assert.deepEqual(
    rpmConfig.bundle.resources,
    linuxConfig.bundle.resources,
    "tauri.linux.conf.json changed its payload — mirror it in tauri.rpm.conf.json",
  );
  assert.deepEqual(rpmConfig.bundle.icon, linuxConfig.bundle.icon);
});

test("the rpm requires the shared libraries by soname, not by distro package name", () => {
  // Fedora renamed its runtime packages (webkit2gtk4.1 -> webkit2gtk4.1-0), so
  // soname requires are what keeps one package installable across releases.
  const depends = rpmConfig.bundle.linux.rpm.depends;
  for (const soname of [
    "libwebkit2gtk-4.1.so.0()(64bit)",
    "libgtk-3.so.0()(64bit)",
    "libayatana-appindicator3.so.1()(64bit)",
  ]) {
    assert.ok(depends.includes(soname), `${soname} must be a hard require`);
  }
});

test("the rpm release workflow is manual-only and builds through the overlay", () => {
  assert.match(workflow, /^on:\s*\n\s*workflow_dispatch:/m);
  assert.doesNotMatch(workflow, /^on:[\s\S]{0,120}?\bpush:/m);
  assert.match(workflow, /--bundles rpm/);
  assert.match(workflow, /--config src-tauri\/tauri\.rpm\.conf\.json/);
  // Tauri names the file after the product name, which contains a space.
  assert.match(workflow, /find src-tauri\/target -type f -name '\*\.rpm'/);
  assert.match(workflow, /rpm -qpR/);
  assert.match(workflow, /\/resources\/server\/server\.js/);
  // A missing secret arrives as an empty TAURI_SIGNING_RPM_KEY, which Tauri
  // parses as an armored key and fails on — after the whole release build.
  assert.match(
    workflow,
    /unset TAURI_SIGNING_RPM_KEY TAURI_SIGNING_RPM_KEY_PASSPHRASE/,
  );
  // Upstream's guard refuses a version that abcwyc/pi-agent-desktop already
  // released, and this fork releases exactly that version — see the workflow
  // comment for why it is skipped. Match the executed command, not the prose.
  assert.doesNotMatch(workflow, /npm run release:verify\s*$/m);
  assert.match(workflow, /run: npm run release:manifest/);
});

test("this fork builds no other installer format", () => {
  // The comment at the top of the workflow names the formats this fork does NOT
  // ship, so the assertion reads the build flags rather than the prose.
  const bundles = [...workflow.matchAll(/--bundles\s+([A-Za-z0-9,"[\].-]+)/g)].map((m) => m[1]);
  assert.deepEqual(bundles, ["rpm"]);
  assert.doesNotMatch(workflow, /tauri-apps\/tauri-action/);
});
