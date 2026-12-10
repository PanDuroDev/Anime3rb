import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const layoutCss = readFileSync(new URL("../src/styles/layout.css", import.meta.url), "utf8");
const controlsCss = readFileSync(new URL("../src/styles/window-controls.css", import.meta.url), "utf8");
const appRust = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
const installerRust = readFileSync(new URL("../src-tauri/src/installer.rs", import.meta.url), "utf8");

assert.match(
  layoutCss,
  /\.app\[data-shell="rail"\]\[data-tauri-desktop="true"\]\s*\{\s*--rail-header-height:\s*60px;/s,
  "rail desktop shell reserves a 60px full-width header row",
);
assert.match(
  layoutCss,
  /\.app\[data-shell="rail"\]\[data-tauri-desktop="true"\] \.app-shell\s*\{[^}]*grid-template-rows:\s*var\(--rail-header-height\)\s+minmax\(0,\s*1fr\)/s,
  "the app shell separates the header row from the rail and page row",
);
assert.match(
  layoutCss,
  /\.app\[data-shell="rail"\]\[data-tauri-desktop="true"\] \.app-main\s*\{\s*display:\s*contents;/s,
  "rail content participates in the two-column shell beneath the header",
);
assert.match(
  layoutCss,
  /\.app\[data-shell="rail"\]\[data-tauri-desktop="true"\] \.topbar\s*\{[^}]*grid-column:\s*1\s*\/\s*-1;[^}]*grid-row:\s*1;/s,
  "the toolbar spans both rail and content columns",
);
assert.match(
  layoutCss,
  /\.app\[data-shell="rail"\]\[data-tauri-desktop="true"\] \.app-sidebar\s*\{[^}]*grid-row:\s*2;[^}]*top:\s*var\(--rail-header-height\)/s,
  "the sidebar starts below the toolbar",
);
assert.match(
  layoutCss,
  /\.app\[data-shell="rail"\]\[data-tauri-desktop="true"\] \.topbar-start\s*>\s*\.window-controls\s*\{\s*display:\s*flex;/s,
  "rail mode shows the inline controls in the toolbar",
);
assert.match(
  layoutCss,
  /\.app\[data-shell="rail"\]\[data-tauri-desktop="true"\] \.window-chrome\s*\{\s*display:\s*none;/s,
  "rail mode hides the pinned duplicate controls",
);

assert.match(
  controlsCss,
  /\.window-control\s*\{[^}]*flex:\s*0\s+0\s+32px;[^}]*width:\s*32px;[^}]*height:\s*40px;/s,
  "desktop controls retain a 32x40px hit area",
);
assert.match(
  controlsCss,
  /@media \(hover: none\), \(pointer: coarse\)\s*\{[^}]*flex-basis:\s*48px;/s,
  "coarse pointers retain 48px control width",
);
assert.match(
  controlsCss,
  /\.window-control::before\s*\{[^}]*width:\s*16px;[^}]*height:\s*16px;/s,
  "traffic-light dots use the larger 16px size",
);
assert.match(
  controlsCss,
  /\.window-control:hover svg,\s*\.window-control:focus-visible svg\s*\{[^}]*opacity:\s*1;[^}]*color:\s*#fff;/s,
  "the individual hovered or focused icon is white",
);
assert.match(
  controlsCss,
  /\.window-controls:hover \.window-control svg\s*\{[^}]*opacity:\s*1;/s,
  "hovering anywhere over the traffic-light group reveals all three glyphs",
);

assert.match(
  layoutCss,
  /\.navigation-menu-toggle,\s*\.navigation-menu-close\s*\{\s*border-radius:\s*6px;/s,
  "the menu and close buttons use a rounded rectangle, not a circular shape",
);
assert.match(
  layoutCss,
  /\.app\[data-shell="phone"\] \.navigation-menu-link\s*\{\s*border-radius:\s*0;/s,
  "phone navigation drawer rows keep square corners",
);
const activeMenuRule = layoutCss.match(/\.navigation-menu-link\.is-active\s*\{([^}]*)\}/s);
assert.ok(activeMenuRule, "the active navigation row has a dedicated style");
assert.ok(!/box-shadow\s*:/.test(activeMenuRule[1]), "active menu rows do not show the left selection stripe");

assert.match(
  appRust,
  /installer::round_corners\(&window\)/,
  "the main desktop window opts into native rounded corners",
);
assert.match(
  installerRust,
  /const DWMWCP_ROUND:\s*u32\s*=\s*2;/,
  "the main app uses the Windows DWM rounded-corner preference",
);
assert.match(
  installerRust,
  /pub fn round_corners\(window: &tauri::WebviewWindow\)/,
  "the rounded-corner helper is available for the main window",
);
assert.match(
  installerRust,
  /pub fn style_window[\s\S]*?square_corners\(&window\)/,
  "the installer retains its existing square-corner styling",
);

console.log("Window-control rail layout regression checks passed.");
