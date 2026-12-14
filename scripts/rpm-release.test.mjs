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

test("the fork's build number is the rpm Release, and it starts at 0", () => {
  // `0` is the first build this fork makes of the author's version, and the
  // same number is the suffix of the GitHub tag (v0.9.4-0). A fork-only rework
  // of that version then raises the Release to 1, which dnf reads as a real
  // upgrade (0.9.4-0 -> 0.9.4-1) instead of "already installed". Keep it at 0
  // for a fresh upstream version: 1 is the slot for the rework, and 0.9.4-0 is
  // below every -1 build of the same version.
  assert.equal(rpmConfig.bundle.linux.rpm.release, "0");
});

test("tag, asset name and package NEVRA all come out of that one value", () => {
  // Three names for one build; a second place to spell the number is a place
  // where they can disagree (an rpm whose file says -1 and whose NEVRA says -0
  // cannot be upgraded by name).
  assert.ok(
    workflow.includes(
      `rpm_release="$(node -p "require('./src-tauri/tauri.rpm.conf.json').bundle.linux.rpm.release")"`,
    ),
    "the workflow must read the build number from tauri.rpm.conf.json",
  );
  assert.match(workflow, /tag="v\$\{version\}-\$\{rpm_release\}"/);
  assert.match(
    workflow,
    /versioned="pi-agent-\$\{version\}-\$\{rpm_release\}\.x86_64\.rpm"/,
  );
  assert.doesNotMatch(
    workflow,
    /pi-agent-\$\{version\}-[0-9]\.x86_64\.rpm/,
    "a hard-coded release in the asset name drifts from the overlay",
  );
});

test("the changelog is read from the author's un-suffixed tag", () => {
  // v0.9.4-0 is this fork's own tag; his release is v0.9.4. Asking his repo for
  // the suffixed one returns nothing, and the release body silently loses his
  // notes while the workflow still reports success.
  assert.match(workflow, /upstream_tag="v\$version"/);
  assert.match(
    workflow,
    /gh release view "\$upstream_tag" --repo "\$UPSTREAM_REPOSITORY"/,
  );
  assert.doesNotMatch(workflow, /gh release view "\$tag" --repo "\$UPSTREAM_REPOSITORY"/);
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
