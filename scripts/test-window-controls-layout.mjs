import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const layoutCss = readFileSync(new URL("../src/styles/shell/layout.css", import.meta.url), "utf8");
const controlsCss = readFileSync(new URL("../src/styles/shell/window-controls.css", import.meta.url), "utf8");
const catalogCss = readFileSync(new URL("../src/styles/pages/catalog.css", import.meta.url), "utf8");
const appRust = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
const installerRust = readFileSync(new URL("../src-tauri/src/installer.rs", import.meta.url), "utf8");
const appTsx = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const foundationCss = readFileSync(new URL("../src/styles/base/foundation.css", import.meta.url), "utf8");
const settingsCss = readFileSync(new URL("../src/styles/pages/settings.css", import.meta.url), "utf8");
const accountCss = readFileSync(new URL("../src/styles/pages/account.css", import.meta.url), "utf8");
const windowsConfig = JSON.parse(readFileSync(new URL("../src-tauri/tauri.windows.conf.json", import.meta.url), "utf8"));
const capabilities = JSON.parse(readFileSync(new URL("../src-tauri/capabilities/default.json", import.meta.url), "utf8"));
const windowControlsTsx = readFileSync(new URL("../src/components/WindowControls.tsx", import.meta.url), "utf8");

assert.match(
  layoutCss,
  /\.app\[data-shell="rail"\]\[data-tauri-desktop="true"\]\s*\{\s*--rail-header-height:\s*var\(--topbar-height\);/s,
  "rail desktop shell reserves a full-width header row as tall as the toolbar",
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
// One pinned copy of the traffic lights serves every window size, so they
// never jump between positions while the window is resized.
assert.match(
  layoutCss,
  /(^|\n)\.topbar-start > \.window-controls\s*\{\s*display:\s*none;/s,
  "the inline toolbar copy stays hidden at every size",
);
assert.ok(
  !/\.window-chrome\s*\{\s*display:\s*none;/.test(layoutCss),
  "no shell hides the pinned traffic lights",
);
assert.ok(
  !/@media[^{]*\{\s*\.window-chrome\s*\{\s*display/.test(controlsCss),
  "the pinned traffic lights do not depend on a width breakpoint",
);
assert.match(
  controlsCss,
  /\.window-chrome\s*\{[^}]*position:\s*fixed;[^}]*top:\s*0;[^}]*left:\s*14px;[^}]*height:\s*var\(--topbar-height, 52px\);/s,
  "the traffic lights are pinned 14px from the left, centred on the toolbar row",
);
assert.match(
  layoutCss,
  /\.app\[data-shell="rail"\]\[data-tauri-desktop="true"\] \.topbar\s*\{[^}]*padding-inline:\s*var\(--window-chrome-space\) var\(--app-gutter\);/s,
  "the rail toolbar leaves room for the pinned traffic lights",
);
assert.match(
  layoutCss,
  /\[data-shell="tablet"\] \.topbar,\s*\.app\[data-tauri-desktop="true"\]\[data-shell="phone"\] \.topbar\s*\{\s*padding-inline-start:\s*var\(--window-chrome-space\);/s,
  "tablet and narrow toolbars leave room for the pinned traffic lights",
);

assert.match(
  controlsCss,
  /\.window-control\s*\{[^}]*flex:\s*0\s+0\s+20px;[^}]*width:\s*20px;[^}]*height:\s*28px;/s,
  "desktop controls sit on the macOS 20px pitch with a 28px-tall hit area",
);
assert.match(
  controlsCss,
  /@media \(hover: none\), \(pointer: coarse\)\s*\{[^}]*flex-basis:\s*48px;/s,
  "coarse pointers retain 48px control width",
);
assert.match(
  controlsCss,
  /\.window-control::before\s*\{[^}]*width:\s*12px;[^}]*height:\s*12px;/s,
  "traffic-light dots use the macOS 12px size",
);
assert.match(
  controlsCss,
  /\.window-control svg\s*\{[^}]*color:\s*rgba\(0,\s*0,\s*0,\s*\.55\);/s,
  "traffic-light glyphs use dark ink on the colored dots",
);
assert.match(
  controlsCss,
  /\.window-controls\.is-inactive:not\(:hover\) \.window-control\s*\{[^}]*--window-control-dot:\s*var\(--window-control-inactive\);/s,
  "an unfocused window shows neutral traffic lights",
);
assert.match(
  controlsCss,
  /\.window-control:active\s*\{\s*filter:\s*brightness\(\.82\);/s,
  "pressing a traffic light darkens its dot",
);
assert.match(
  controlsCss,
  /\.window-controls:hover \.window-control svg\s*\{[^}]*opacity:\s*1;/s,
  "hovering anywhere over the traffic-light group reveals all three glyphs",
);
assert.match(
  windowControlsTsx,
  /isFocused\(\)/,
  "the traffic lights read the native focus state on mount",
);
assert.match(
  windowControlsTsx,
  /onFocusChanged\(/,
  "the traffic lights follow native focus changes",
);
assert.match(
  windowControlsTsx,
  /focused \? "" : " is-inactive"/,
  "the controls expose their unfocused state to the styles",
);
assert.match(
  foundationCss,
  /--window-control-inactive:\s*#5c5c5e;/,
  "dark windows use a dim neutral inactive traffic light",
);
assert.match(
  foundationCss,
  /--window-control-inactive:\s*#d1d1d6;/,
  "light windows use a pale neutral inactive traffic light",
);
const sidebarActiveRule = layoutCss.match(/\.sidebar-link\.is-active\s*\{([^}]*)\}/s);
assert.ok(sidebarActiveRule, "the sidebar has a selected button style");
assert.ok(!/box-shadow/.test(sidebarActiveRule[1]), "selected sidebar buttons only use a background, with no white left stripe");
const finishCss = readFileSync(new URL("../src/styles/finish/macos-finish.css", import.meta.url), "utf8");
const libraryActiveRule = finishCss.match(/\.library-menu button\.is-active\s*\{([^}]*)\}/s);
assert.ok(libraryActiveRule, "the library menu has a selected button style");
assert.ok(!/box-shadow/.test(libraryActiveRule[1]), "selected library menu buttons only use a background, with no white left stripe");

assert.match(
  layoutCss,
  /\.app\[data-shell="phone"\] \.navigation-menu-link\s*\{\s*border-radius:\s*var\(--radius-control\);/s,
  "phone navigation drawer rows retain rounded corners",
);
const activeMenuRule = layoutCss.match(/\.navigation-menu-link\.is-active\s*\{([^}]*)\}/s);
assert.ok(activeMenuRule, "the active navigation row has a dedicated style");
assert.match(activeMenuRule[1], /border-color:\s*transparent;/, "the active row has no visible edge stripe");
assert.ok(!/box-shadow\s*:/.test(activeMenuRule[1]), "active menu rows do not use an inset selection stripe");

const sectionHeadingRule = catalogCss.match(/\.home-page \.section-head\.rail-head,\s*\.catalog-page \.section-head\s*\{([^}]*)\}/s);
assert.ok(sectionHeadingRule, "home rails and catalogue section headings share the same heading rule");
assert.ok(
  !/border-(?:block-end|bottom)\s*:/.test(sectionHeadingRule[1]),
  "section headings do not draw a divider line between their titles and anime cards",
);
assert.match(
  sectionHeadingRule[1],
  /padding-block-end:\s*var\(--space-2, 8px\);/,
  "the spacing below section titles is preserved after removing the divider",
);

assert.match(
  appTsx,
  /data-tauri-windows=\{[\s\S]*?isTauri\(\)[\s\S]*?Windows/i,
  "only the native Windows Tauri app receives the custom window-radius marker",
);
assert.match(
  foundationCss,
  /html:has\(\.app\[data-tauri-windows="true"\]\),\s*body:has\(\.app\[data-tauri-windows="true"\]\)\s*\{[^}]*height:\s*100%;[^}]*overflow:\s*clip;[^}]*background:\s*transparent;/s,
  "the Windows document viewport is fixed, clipped without creating a scroll container, and transparent",
);
assert.match(
  foundationCss,
  /body:has\(\.app\[data-tauri-windows="true"\]\) #root\s*\{[^}]*height:\s*100%;[^}]*min-height:\s*0;[^}]*overflow:\s*clip;/s,
  "the Windows root fills the native viewport without becoming a page scroll root",
);
const windowsSurfaceRule = foundationCss.match(/\.app\[data-tauri-windows="true"\]\s*\{([^}]*)\}/s);
assert.ok(windowsSurfaceRule, "the Windows app surface has a dedicated viewport rule");
assert.match(windowsSurfaceRule[1], /height:\s*100dvh;/, "the Windows app surface fills the native window height");
assert.match(windowsSurfaceRule[1], /border-radius:\s*12px;/, "the Windows app surface retains its exact 12px radius");
assert.match(layoutCss.match(/\.app\[data-tauri-windows="true"\]\s*\{([^}]*)\}/s)[1], /overflow:\s*clip;/, "rounded corners clip content without creating a scroll container");
assert.ok(!/overflow:\s*hidden/.test(windowsSurfaceRule[1]), "the rounded app surface does not trap sticky descendants in an overflow-hidden scroll root");

assert.match(
  layoutCss,
  /\.app\[data-tauri-windows="true"\] \.app-shell\s*\{[^}]*height:\s*100%;[^}]*min-height:\s*0;/s,
  "the Windows app shell is constrained to the native viewport",
);
assert.match(
  layoutCss,
  /\.app\[data-tauri-windows="true"\] \.app-main\s*\{[^}]*height:\s*100%;[^}]*min-height:\s*0;/s,
  "the Windows main column can shrink within the fixed shell",
);
assert.match(
  layoutCss,
  /\.app\[data-tauri-windows="true"\] #main-content\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior-y:\s*contain;/s,
  "only the active page content owns vertical scrolling inside the app",
);
assert.match(
  layoutCss,
  /\.app\[data-tauri-windows="true"\]:not\(\[data-shell="rail"\]\):not\(\[data-shell="phone"\]\) \.app-main\s*\{[^}]*padding:\s*0;/s,
  "the Windows desktop and tablet column has no outer padding that would leave a dead band",
);
assert.match(
  layoutCss,
  /\.app\[data-tauri-windows="true"\]:not\(\[data-shell="rail"\]\):not\(\[data-shell="phone"\]\) \.topbar\s*\{[^}]*margin-inline:\s*0;/s,
  "the toolbar spans the full Windows content column after the gutter moved inside the page",
);
assert.match(
  layoutCss,
  /\.app\[data-tauri-windows="true"\]:not\(\[data-shell="rail"\]\):not\(\[data-shell="phone"\]\) #main-content\s*\{[^}]*padding:\s*0 var\(--app-gutter\) var\(--space-8\);[^}]*overflow-x:\s*clip;/s,
  "the page gutter and bottom spacing live inside the scrolling content, with horizontal clipping",
);
assert.match(
  foundationCss,
  /\.app\[data-tauri-windows="true"\]\[data-maximized="true"\]\s*\{\s*border-radius:\s*0;/s,
  "the maximized Windows window drops the rounded transparent corners",
);
assert.match(appTsx, /getCurrentWindow\(\)/, "the app reads the native window state for maximized corners");
assert.match(appTsx, /isMaximized\(\)/, "the app checks the native maximized state");
assert.match(appTsx, /onResized\(/, "the app tracks native window resize and maximize changes");
assert.match(
  appTsx,
  /data-maximized=\{windowMaximized \? "true" : undefined\}/,
  "the app exposes the maximized state to the window frame styles",
);
assert.ok(
  capabilities.permissions.includes("core:window:allow-is-maximized"),
  "the main window may query its native maximized state",
);
assert.ok(
  capabilities.permissions.includes("core:window:allow-is-focused"),
  "the traffic lights may query the native focus state",
);
assert.equal(windowsConfig.app.windows.length, 1, "the Windows override defines the main app window");
assert.equal(windowsConfig.app.windows[0].transparent, true, "the Windows main window uses a transparent native surface");
assert.equal(windowsConfig.app.windows[0].shadow, false, "the Windows main window avoids a rectangular native shadow");
assert.equal(windowsConfig.app.windows[0].noRedirectionBitmap, true, "the transparent Windows window avoids the initial redirection bitmap flash");
assert.equal(windowsConfig.app.windows[0].decorations, false, "the Windows main window stays frameless");

assert.match(
  layoutCss,
  /\.topbar\s*\{[^}]*flex:\s*0 0 auto;[^}]*grid-template-columns:\s*auto minmax\(0,\s*1fr\) auto;/s,
  "the header keeps its intrinsic height instead of shrinking under tall page content",
);
assert.match(
  layoutCss,
  /\.app\[data-shell="phone"\] \.topbar\s*\{[^}]*padding-block:\s*var\(--space-2\) var\(--space-3\);/s,
  "the phone header leaves clear space below the search field",
);
assert.match(
  finishCss,
  /html body \.searchbox\s*\{[^}]*padding:\s*0 12px 0 4px;[^}]*border-radius:\s*var\(--radius-media\);/s,
  "the search bar keeps its rounded shape with an inset submit button",
);
assert.match(
  finishCss,
  /html body \.searchbox button\s*\{[^}]*border-radius:\s*var\(--radius-control\);/s,
  "the search submit button is rounded inside the search bar",
);
assert.match(
  appTsx,
  /function phonePlaceOf\([\s\S]*?case "anime":\s*case "settings":\s*case "account":\s*return "page";\s*case "watch":\s*case "watch-media":\s*case "profiles":\s*case "signin":\s*case "signup":\s*return "task";[\s\S]*?phoneNavVisible = phonePlace === "tab"/s,
  "phone navigation stays off pages opened from another page and full-screen tasks",
);
assert.match(
  appTsx,
  /data-phone-nav=\{phoneNavVisible \? "true" : "false"\}/,
  "the app exposes whether the phone navigation is present",
);
assert.match(
  layoutCss,
  /\.app\[data-shell="phone"\]\[data-phone-nav="true"\] \.app-main\s*\{[^}]*--bottom-nav-height/s,
  "only routes with the phone navigation reserve space for it",
);
assert.match(
  layoutCss,
  /\.app\[data-shell="phone"\]\[data-phone-nav="false"\] \.app-main\s*\{[^}]*--space-6/s,
  "routes without the phone navigation keep their bottom edge clear",
);
assert.match(
  layoutCss,
  /\.app\[data-shell="phone"\] #main-content\s*\{\s*overflow-x:\s*clip;/s,
  "phone content clips the rail bleed without a horizontal scrollbar",
);
assert.match(
  settingsCss,
  /\.settings-section-heading > \.settings-actions\s*\{\s*width:\s*auto;/s,
  "phone settings keep the heading action compact instead of overflowing the page width",
);

assert.match(
  accountCss,
  /\.profile-picker\s*\{[^}]*position:\s*relative;[^}]*min-height:\s*100%;/s,
  "the profile picker stays in the page flow so the topbar drag region and rounded window edges remain visible",
);
assert.ok(
  !/\.profile-picker\s*\{[^}]*position:\s*fixed/s.test(accountCss),
  "the profile picker no longer covers the whole window as a fixed layer",
);

assert.ok(!/round_corners/.test(appRust + installerRust), "the implementation no longer relies on the system-defined DWM radius");
assert.match(
  installerRust,
  /pub fn style_window[\s\S]*?window\.set_shadow\(true\)[\s\S]*?square_corners\(&window\)/,
  "the installer restores its native shadow and square-corner treatment",
);

// Round icon buttons: every side takes the same size, and rows never squeeze them.
const iconButtonsCss = readFileSync(new URL("../src/styles/ui/icon-buttons.css", import.meta.url), "utf8");
for (const side of ["width", "min-width", "height", "min-height"]) {
  assert.match(iconButtonsCss, new RegExp(`\\n  ${side}: var\\(--icon-button\\);`), `icon buttons set their ${side} from one size`);
}
assert.match(iconButtonsCss, /\.music-control,[\s\S]*?\{ flex-shrink: 0; \}/, "icon buttons keep their size beside long titles");
assert.match(
  readFileSync(new URL("../src/styles.css", import.meta.url), "utf8").trim(),
  /icon-buttons\.css";$/,
  "the icon button sizes load after the older touch rules",
);

console.log("Window chrome, contained scrolling, and catalogue heading regression checks passed.");
