# The RPM release (this fork)

This fork is the **RPM distribution** of [abcwyc/pi-agent-desktop](https://github.com/abcwyc/pi-agent-desktop).
It adds packaging only: the app, its features and its version come from the
original author, and the fork's `main` is kept mergeable with his tree.

Nothing upstream is edited to get the package. Everything here is a new file, so
`git merge upstream/main` stays clean:

| File | Role |
| --- | --- |
| `src-tauri/tauri.rpm.conf.json` | Tauri config overlay: rpm target, Fedora requires, fork build number, no updater artifacts |
| `.github/workflows/release-rpm.yml` | Builds the rpm and publishes it as a GitHub Release |
| `scripts/rpm-release.test.mjs` | Keeps the overlay in step with upstream's Linux bundle settings, and tag / file name / NEVRA in step with the build number |
| `docs/rpm-release.md` | This note |

`tauri.conf.json` and `tauri.linux.conf.json` stay byte-identical to upstream —
the overlay is passed with `tauri build --config`, which merges last and wins.
`npm test` fails if upstream changes the Linux payload (`bundle.resources`,
`bundle.icon`) and the overlay stops matching it, because an rpm that ships a
payload the launcher expects differently breaks on the user's machine, not in CI.

## Install on Fedora / RHEL

```bash
sudo dnf install \
  "https://github.com/larsn03/pi-agent-desktop/releases/latest/download/pi-agent-latest.x86_64.rpm"
```

Launch with `pi-agent-desktop` (also in the application menu as “Pi Agent”).

Upgrade with the same command, or after downloading a file:

```bash
sudo dnf upgrade pi-agent            # once any local install exists
sudo rpm -Uvh pi-agent-*.x86_64.rpm
```

The package is named `pi-agent`; the payload is ~310 MB installed (96 MB
downloaded — measured on the 0.8.9 and 0.9.4 builds, and the number moves with
the bundled pi) because it carries its own Node runtime and the packaged Next.js
server:

```
/usr/bin/pi-agent-desktop                       launcher
/usr/lib/Pi Agent/resources/server/             packaged Next.js server
/usr/lib/Pi Agent/resources/node/node           the Node it runs on
/usr/share/applications/Pi Agent.desktop        menu entry
/usr/share/icons/hicolor/*/apps/pi-agent-desktop.png
```

No key import and no `--nogpgcheck` are needed: `dnf` does not check signatures
of packages named on the command line (`localpkg_gpgcheck` defaults to false,
and `/etc/dnf/dnf.conf` here does not set it). Set the
`TAURI_SIGNING_RPM_KEY` and `TAURI_SIGNING_RPM_KEY_PASSPHRASE` secrets in
Settings › Secrets and Actions if you want an OpenPGP-signed package for hosts
that do turn `localpkg_gpgcheck` on.

Requires are declared by **soname** (`libwebkit2gtk-4.1.so.0()(64bit)`,
`libgtk-3.so.0()(64bit)`, `libayatana-appindicator3.so.1()(64bit)`,
`librsvg-2.so.2()(64bit)`, `hicolor-icon-theme`) rather than by package name,
because Fedora renamed its runtime packages (`webkit2gtk4.1` → `webkit2gtk4.1-0`)
— soname requires resolve on every Fedora and RHEL release that has the library.

## Updating

The in-app updater is **off** in this fork, on purpose:

- the updater plugin is only registered when the public key is compiled in
  (`option_env!("PI_AGENT_DESKTOP_UPDATER_PUBLIC_KEY")` in `src-tauri/src/lib.rs`),
  and the fork has no `TAURI_SIGNING_PRIVATE_KEY` to sign an update payload with,
  and
- `bundle.createUpdaterArtifacts` is `false` in the overlay, so no `.sig` and no
  `latest.json` are published next to the rpm.

Settings › General › Version & Updates still reports the upstream version and
links to the release; `dnf` is what actually updates the package.

In-app updates *are* possible later: `tauri-plugin-updater` ≥ 2.11 installs
`.rpm` payloads, and Tauri 2.12 treats an rpm as a self-contained updater
artifact. Doing it needs a key pair of this fork (`npx tauri signer generate`),
the `TAURI_SIGNING_PRIVATE_KEY` / `TAURI_UPDATER_PUBLIC_KEY` secrets, and
`createUpdaterArtifacts: true` in the overlay — the install step then runs
through the system package manager and asks for authorization.

## Building it yourself

On Fedora (the packages below are the build-time equivalents of what upstream's
Linux CI installs with apt):

```bash
sudo dnf install rpm-build binutils gcc make \
  webkit2gtk4.1-devel gtk3-devel libayatana-appindicator-gtk3-devel librsvg2-devel \
  openssl-devel glib2-devel
npm ci
npm run desktop:prepare
npx tauri build --target x86_64-unknown-linux-gnu --bundles rpm \
  --config src-tauri/tauri.rpm.conf.json
```

Output: `src-tauri/target/x86_64-unknown-linux-gnu/release/bundle/rpm/`.
Tauri names the file after the product name, which contains a space
(`Pi Agent-0.9.4-0.x86_64.rpm`); the workflow renames it to
`pi-agent-<version>-<build>.x86_64.rpm`, where `<build>` is
`bundle.linux.rpm.release` in the overlay.

Checked on Fedora 45 against the published `v0.9.4-0` asset: `rpm -qpi` reports
`pi-agent 0.9.4-0`, License `MIT`, no signature; `rpm -qpR` lists each soname
require twice (the overlay plus the libraries `rpm` detects itself) and every
one of them resolves — `webkit2gtk4.1`, `gtk3`,
`libayatana-appindicator-gtk3`, `librsvg2`, `hicolor-icon-theme`. The stable
`…/releases/latest/download/pi-agent-latest.x86_64.rpm` link points at it, and
the release body carries his 0.9.4 notes — proof the workflow asked his repo
for the un-suffixed `v0.9.4` instead of the tag this fork invented.
The same checks on the older 0.8.8 build, which still shipped as `0.8.8-1`
under the pre-build-number scheme, also showed
`dnf install --assumeno ./pi-agent-0.8.8-1.x86_64.rpm` planning a clean
single-package transaction.

**Homebrew trap:** if `pkg-config` comes from Homebrew, its default search path
excludes `/usr/lib64/pkgconfig`, so `webkit2gtk-4.1` looks missing although
`webkit2gtk4.1-devel` is installed. Prefix the build with
`PKG_CONFIG_PATH=/usr/lib64/pkgconfig` (plus the directory of any `-devel`
package kept out of the system, e.g.
`PKG_CONFIG_PATH=<sysroot>/usr/lib/pkgconfig:/usr/lib64/pkgconfig LIBRARY_PATH=<sysroot>/usr/lib`).

## Publishing a release

Actions › **Publish RPM release** › Run workflow, on the commit that should ship.
The job builds the rpm, verifies the payload (launcher, desktop entry, icons,
packaged server, bundled Node, component manifest) and then creates or updates
the `v<version>-<build>` release with:

```
pi-agent-<version>-<build>.x86_64.rpm   the package
pi-agent-latest.x86_64.rpm              same file, stable name for …/releases/latest/download/
component-versions.json                 the bundled pi / pi-web versions
```

The release notes are copied from the same tag in `UPSTREAM_REPOSITORY`
(editable at the top of the workflow) — his tag is the plain `v<version>`, so
the workflow asks for that one and not for the suffixed tag this fork
invented. The fork's release therefore carries the original author's changelog
plus the install line.

Version comes from `src-tauri/pi-agent-desktop-package.json`, like upstream.
`<build>` comes from `bundle.linux.rpm.release` in the overlay and starts at
**0**: it is the rpm Release number, the tag suffix (`v0.9.4-0`) and the file
suffix in one value, which `scripts/rpm-release.test.mjs` enforces so the three
cannot disagree. The app's own update check does not read this fork's tags at
all (`lib/app-updates.ts` queries `abcwyc/pi-agent-desktop`), so the suffix
can never make the running app think an update is waiting.

### Reworking a version without a new upstream one

A fork-only fix (a packaging or shell change that does not touch upstream's
version) must not invent `0.9.5`: the version is the version the author
released, and a fork ahead of his tag breaks the next merge. It raises the build
number instead — `bundle.linux.rpm.release` `0` → `1` in the overlay — and the
workflow then publishes `v0.9.4-1` with `pi-agent-0.9.4-1.x86_64.rpm`:

```bash
v=$(node -p "require('./src-tauri/pi-agent-desktop-package.json').version")
b=$(node -p "require('./src-tauri/tauri.rpm.conf.json').bundle.linux.rpm.release")
git tag "v${v}-${b}" && git push origin "v${v}-${b}"
```

That is the whole point of starting at 0: the rework is a higher rpm Release of
the same version, so `dnf upgrade` moves `0.9.4-0` to `0.9.4-1` by itself. With
the old scheme — a fork fix re-uploading the same `0.9.4-1` (`--clobber`) — the
NEVRA did not change, `dnf install` answered "already installed", and the only
way over was `dnf reinstall ./<file>.rpm`.

One consequence stays: the workflow writes the release body only when the
release does not exist yet, so a rework is not announced — edit the body with
`gh release edit v<version>-<build> --notes-file …`.

Upstream's `npm run release:verify` is skipped in this workflow on purpose: its
last check demands a version *newer* than the latest release of
`abcwyc/pi-agent-desktop`, and this fork ships exactly the version he just
released, so the guard would fail every release that should ship. The `pi` and
`pi-web` checks in that same script are his release gate (`release.yml`); this
fork inherits the versions he already shipped, and writes the manifest those
versions go into.

## The other release workflows stay off

`release.yml` (DMG + NSIS + deb), `publish.yml`, `release-add-intel-mac.yml` and
`component-updates.yml` are disabled in this fork's Actions settings — their
*content* is untouched, so upstream merges stay clean, and re-enabling is a
button, not a patch:

```bash
gh api -X PUT repos/larsn03/pi-agent-desktop/actions/workflows/release.yml/enable
gh api -X PUT repos/larsn03/pi-agent-desktop/actions/workflows/<name>.yml/disable
```

## Pulling the original author's patches

```bash
git fetch upstream --tags
git merge upstream/main          # or: git rebase upstream/main
git push origin main
```

His tags and ours no longer collide, because only ours carry the build suffix:
`v0.9.4` is his release commit (fetched, and an ancestor of our history),
`v0.9.4-0` is ours. The releases before the suffix — `v0.8.8`, `v0.8.9` — are
fork commits under his names, so `git fetch upstream --tags` reports them as
"would change existing tags" and skips them; that is expected, and moving one
would rewrite a published release. From `v0.9.4-0` on the fetch stays clean.

Then run **Publish RPM release** again. If he adds a Linux resource,
`scripts/rpm-release.test.mjs` fails until `src-tauri/tauri.rpm.conf.json`
carries it too — that is the one place this fork has to follow him by hand.

When the version in `src-tauri/pi-agent-desktop-package.json` moves (it changes
only through his merge), set `bundle.linux.rpm.release` back to `0` so the new
version starts a fresh build series and `v<version>-1` stays free for its
rework.
