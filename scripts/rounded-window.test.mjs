import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

const readText = async (path) =>
  (await readFile(join(root, path), "utf8")).replace(/\r\n/g, "\n");

const windowRs = await readText(join("src-tauri", "src", "shell", "window.rs"));
const controlsTs = await readText(join("components", "desktop", "WindowControls.tsx"));
const starterRoute = await readText(join("app", "api", "custom-css", "route.ts"));
const themeCss = await readText(join("app", "native-theme.css"));

/** The rounded-window half of the fork stylesheet, and nothing around it. */
const roundedSection = () => {
  const heading = themeCss.indexOf("/* Linux rounded window");
  assert.ok(heading >= 0, "native-theme.css lost its Linux rounded window section");
  const end = themeCss.indexOf("/* Desktop motion", heading);
  assert.ok(end > heading, "the Linux rounded window section is no longer followed by Desktop motion");
  // Back up to the divider that opens the next header.
  const nextDivider = themeCss.lastIndexOf("/* ------", end);
  return themeCss.slice(heading, nextDivider);
};

/**
 * Every stylesheet rule that covers the whole window (`position: fixed` plus
 * `inset: 0`). Such a layer escapes `.app-shell`'s clip, so it has to carry the
 * window corners itself or it fills them with its own dim.
 */
const fullWindowOverlays = async () => {
  const found = new Set();
  for (const file of ["app/globals.css", "app/settings.css", "app/native-theme.css"]) {
    let selector = null;
    let fixed = false;
    let inset = false;
    const close = () => {
      if (selector && fixed && inset) found.add(selector);
      selector = null;
    };
    for (const line of (await readText(file)).split("\n")) {
      const open = line.match(/^([.#a-zA-Z][^{]*)\{\s*$/);
      if (open) {
        close();
        selector = open[1].trim();
        fixed = inset = false;
        continue;
      }
      if (/^\s*\}/.test(line)) {
        close();
        continue;
      }
      if (/position:\s*fixed/.test(line)) fixed = true;
      if (/inset:\s*0\b/.test(line)) inset = true;
    }
    close();
  }
  return [...found].sort();
};

test("only a Wayland window is made transparent", () => {
  // mutter rounds a window only while it uses client-side decorations, so the
  // frameless app window ends in a 90° corner and CSS alone cannot fix that.
  // X11 is deliberately left alone: without a compositor the transparent
  // corners show garbage, and the native background colour there is what keeps
  // the first paint from flashing.
  const waylandGuard = /#\[cfg\(target_os = "linux"\)\]\s*\n\s*if is_wayland\(\)\s*\{\s*\n\s*builder = builder\s*\n\s*\.transparent\(true\)/;
  assert.match(windowRs, waylandGuard, "the transparent window is no longer Linux + Wayland only");
  assert.match(
    windowRs,
    /ROUNDED_WINDOW_MARKER_SCRIPT: &str =\s*\n?\s*r#".*native-rounded-window/,
    "the shell no longer tells the page to round its corners",
  );
  assert.match(
    windowRs,
    /if !is_wayland\(\)\s*\{\s*\n\s*builder = builder\.background_color/,
    "X11 lost its opaque native background: corners there would show through nothing",
  );
});

test("the page paints the corners and leaves the app surface opaque", () => {
  const section = roundedSection();
  // A token of its own, so custom.css can retune or disable it without moving
  // every control in the app.
  assert.match(themeCss, /--window-radius:\s*\d+px;/, "--window-radius is not defined");
  assert.match(
    section,
    /html\.native-rounded-window,\s*\nhtml\.native-rounded-window body\s*\{\s*\n\s*background: transparent;/,
    "the page still paints an opaque rectangle behind the round shell",
  );
  assert.match(
    section,
    /html\.native-rounded-window \.app-shell \{\s*\n\s*border-radius: var\(--window-radius\);/,
    ".app-shell is not rounded with the token",
  );
  // The sidebar and the chat column must stay opaque: only the corner arcs may
  // go transparent, otherwise the window reads as a washed-out blur.
  assert.ok(
    !section.includes(".app-main-column") && !section.includes(".app-sidebar"),
    "the rounded section changed an app surface's background — corners only",
  );
});

test("every full-window layer carries the same corners", async () => {
  const section = roundedSection();
  const overlays = await fullWindowOverlays();
  assert.ok(overlays.length >= 5, `the overlay scan found too little: ${overlays.join(", ")}`);
  for (const overlay of overlays) {
    assert.ok(
      section.includes(overlay),
      `${overlay} covers the whole window but is not rounded — it would square the corners off`,
    );
  }
  // The maximized rule has to list the same layers: there the corners go back
  // to square, and a layer left rounded would show wallpaper in its notch.
  const square = section.slice(section.indexOf("window-maximized"));
  for (const overlay of overlays) {
    assert.ok(square.includes(overlay), `${overlay} stays rounded while maximized`);
  }
});

test("a maximized window stops rounding itself", () => {
  assert.match(
    roundedSection(),
    /html\.native-rounded-window\.window-maximized \.app-shell[^\n]*\n[^\n]*\n?\s*\.settings-dialog-backdrop[\s\S]*?border-radius: 0;/,
    "a maximized window still cuts corner notches",
  );
  assert.match(
    controlsTs,
    /classList\.toggle\("window-maximized", value\)/,
    "the page no longer learns that the window is maximized",
  );
});

test("custom.css is told how to retune it", () => {
  // The starter file is the only place a user finds these names.
  assert.match(starterRoute, /--window-radius/);
  assert.match(starterRoute, /--radius-xs\/sm\/md\/lg\/xl/);
});
