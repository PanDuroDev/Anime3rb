import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [foundation, playerCss, playerComponent, settingsCss, ambientCss] = await Promise.all([
  readFile("src/styles/foundation.css", "utf8"),
  readFile("src/styles/player.css", "utf8"),
  readFile("src/components/Player.tsx", "utf8"),
  readFile("src/styles/settings.css", "utf8"),
  readFile("src/styles/ambient.css", "utf8"),
]);

function readRule(css, selector) {
  // Match a complete selector at the start of a line. A substring search for
  // ".player {" also matches descendants such as "html[dir=rtl] .app .player".
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Match selectors inside grouped rules too, including selectors followed
  // by a comma. The opening brace belongs to the whole selector group.
  const marker = new RegExp("(^|\\n)[\\t ]*" + escapedSelector + "[\\t ]*(?=,|\\{)", "m");
  const match = marker.exec(css);
  assert.ok(match, "Missing CSS rule: " + selector);

  const open = css.indexOf("{", match.index + match[0].length);
  const close = css.indexOf("}", open + 1);
  assert.ok(close > open, "Unclosed CSS rule: " + selector);

  const declarations = {};
  for (const declaration of css.slice(open + 1, close).replace(/\/\*[\s\S]*?\*\//g, "").split(";")) {
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    const name = declaration.slice(0, colon).trim();
    const value = declaration.slice(colon + 1).trim();
    if (name) declarations[name] = value;
  }
  return declarations;
}

// The player sits on a video, so it keeps the app's dark macOS colours in both
// themes. These exact tokens must hold even as app-wide tokens evolve.
const playerTokens = {
  "--accent": "#0a84ff",
  "--accent-contrast": "#ffffff",
  "--accent-tint": "rgba(10, 132, 255, .16)",
  "--accent-tint-strong": "rgba(10, 132, 255, .28)",
  "--bg": "#2c2c2e",
  "--black": "#000000",
  "--line": "rgba(255, 255, 255, .12)",
  "--line-strong": "#8e8e93",
  "--focus-ring": "#409cff",
  "--muted": "#bdbdc1",
  "--radius-md": "12px",
  "--radius-pill": "999px",
  "--radius-xs": "6px",
  "--scrollbar-thumb": "#555557",
  "--scrollbar-thumb-hover": "#6e6e70",
  "--shadow-popover": "0 12px 32px rgba(0, 0, 0, .35), 0 2px 6px rgba(0, 0, 0, .2)",
  "--soft": "rgba(255, 255, 255, .12)",
  "--text": "#f5f5f7",
  "--white": "#ffffff",
};
const darkTokens = playerTokens;
const lightTokens = playerTokens;

const playerVariables = new Set(
  [...playerCss.matchAll(/var\(\s*(--[\w-]+)/g)].map((match) => match[1]),
);

// The volume range owns this value locally; it is not an application theme token.
const volumeRule = readRule(playerCss, ".volume");
assert.equal(volumeRule["--volume-progress"], "100%");
playerVariables.delete("--volume-progress");
// Shared motion token used by both the Settings screen and player switch.
playerVariables.delete("--transition-fast");
// Shared menu motion, used by every menu in the app.
playerVariables.delete("--motion-menu");
playerVariables.delete("--spring");
// Each loading-indicator spoke sets its own index inline; not a theme token.
playerVariables.delete("--spoke");
// The volume swipe bar sets its level inline; not a theme token.
playerVariables.delete("--level");
// The window's corner radius clips the Cinematic light glow; window shape, not a theme token.
playerVariables.delete("--window-overlay-radius");

const darkRule = readRule(foundation, ".player");
const lightRule = readRule(foundation, ':root[data-theme="light"] .player');

for (const variable of playerVariables) {
  assert.ok(
    Object.hasOwn(darkTokens, variable),
    "Add an explicit dark-mode player baseline for " + variable,
  );
  assert.ok(
    Object.hasOwn(lightTokens, variable),
    "Add an explicit light-mode player baseline for " + variable,
  );
}

for (const [variable, expected] of Object.entries(darkTokens)) {
  assert.equal(
    darkRule[variable],
    expected,
    "Dark player token drifted: " + variable,
  );
}
for (const [variable, expected] of Object.entries(lightTokens)) {
  assert.equal(
    lightRule[variable],
    expected,
    "Light player token drifted: " + variable,
  );
}

// Playback progress and the settings menu use macOS/iOS rounded geometry:
// capsule progress, a rounded translucent popover and rounded menu rows.
const progressTrackRule = readRule(playerCss, ".player .chapters i");
const settingsPanelRule = readRule(playerCss, ".player .panel");
const settingsBackRule = readRule(playerCss, ".player .panel-back");
const settingsOptionRule = readRule(playerCss, ".player .option");
const settingsIconRule = readRule(playerCss, ".player .option svg");
const seekFeedbackRule = readRule(playerCss, ".seek-feedback");
const centerButtonRule = readRule(playerCss, ".player .center");

assert.equal(progressTrackRule["border-radius"], "var(--radius-pill)");
assert.ok(
  playerComponent.includes('"linear-gradient(to right, #ffffff 0 "'),
  "Played progress must use white instead of the old blue accent.",
);
assert.ok(
  !playerComponent.includes("linear-gradient(to right, #2563eb"),
  "The progress fill must not retain the old blue accent.",
);
assert.equal(settingsPanelRule["border-radius"], "12px");
assert.ok(settingsPanelRule["box-shadow"].endsWith("var(--shadow-popover)"));
assert.ok(settingsPanelRule["backdrop-filter"].startsWith("blur("), "The settings menu must be translucent.");
assert.equal(settingsBackRule["border-radius"], "var(--radius-xs)");
assert.equal(settingsOptionRule["border-radius"], "var(--radius-xs)");
assert.equal(settingsIconRule.color, "var(--text)");
assert.equal(seekFeedbackRule["border-radius"], "var(--radius-md)");
assert.equal(centerButtonRule["border-radius"], "50%");

// Control buttons are round hover targets in every pointer and keyboard state.
// Next and Skip are rounded rectangles; Unlock is a capsule. None lift on hover.
const controlButtonRule = readRule(playerCss, ".player .btn");
const pillRule = readRule(playerCss, ".player .pill");
const pillHoverRule = readRule(playerCss, ".player .pill:hover");
const nextLabelRule = readRule(playerCss, ".pill.next .next-label");
const nextHoverLabelRule = readRule(playerCss, ".pill.next:hover .thumb ~ .next-label .next-text");
const nextHoverLabelContainerRule = readRule(playerCss, ".pill.next:hover .thumb ~ .next-label");
const unlockRule = readRule(playerCss, ".unlock");
const unlockHoverRule = readRule(playerCss, ".unlock:hover");

assert.equal(controlButtonRule["border-radius"], "var(--radius-pill)");
assert.ok(playerCss.includes(".player .btn:hover:not(:disabled)"));
assert.ok(playerCss.includes(".player .btn:focus-visible:not(:disabled)"));
assert.ok(playerCss.includes(".player .btn:active:not(:disabled)"));
assert.equal(pillRule["border-radius"], "10px");
assert.equal(pillHoverRule.transform, "none", "Next and Skip must not lift on hover.");
assert.equal(pillRule.background, "rgba(30, 30, 32, .62)", "Next and Skip are dark glass.");
assert.equal(centerButtonRule.background, pillRule.background, "The centre button shares the pills' glass.");
assert.equal(nextHoverLabelRule["border-radius"], "0");
assert.equal(nextHoverLabelRule.padding, "0");
assert.equal(nextHoverLabelRule.border, "0");
assert.equal(nextHoverLabelRule.background, "transparent");
assert.equal(nextHoverLabelRule.color, "#ffffff");
assert.equal(nextLabelRule.padding, "2px 0");
assert.equal(nextHoverLabelContainerRule.color, "#ffffff");
assert.equal(nextHoverLabelContainerRule.background, "rgba(15, 15, 15, .4)");
assert.ok(playerCss.includes(".player .pill:focus-visible"));
const hiddenRowRule = readRule(playerCss, ".player.hide .row");
assert.equal(hiddenRowRule.visibility, "hidden");
assert.ok(!Object.hasOwn(hiddenRowRule, "display"), "Skip and Next must stay in place when the controls hide.");
assert.equal(unlockRule["border-radius"], "var(--radius-pill)");
assert.equal(unlockRule["min-height"], "36px");
assert.equal(unlockRule.background, pillRule.background);
assert.equal(unlockRule.color, "var(--white)");
assert.equal(unlockHoverRule.color, "var(--white)");
assert.ok(
  playerComponent.includes('<Icon name="unlock" size={18} />'),
  "Unlock icon should match the 18px Next and Skip action icons.",
);

// Pause and buffering blur the video surface, then remove the blur smoothly
// as soon as playback resumes. Clip the filter to the video frame.
const videoRule = readRule(playerCss, ".player video");
assert.equal(videoRule["clip-path"], "inset(0 round 8px)", "The pause/loading blur must follow the rounded player frame.");
assert.ok(
  /\.player\.theater video \{ clip-path: inset\(0\); \}/.test(playerCss),
  "Theater and fullscreen video stay edge-to-edge with a square clip.",
);
assert.equal(videoRule.filter, "blur(0)");
assert.equal(videoRule.transition, "filter .22s ease");
assert.ok(
  Object.hasOwn(readRule(playerCss, ".player:not(.is-playing) video"), "filter"),
  "Paused video state must enable the blur.",
);
assert.ok(
  Object.hasOwn(readRule(playerCss, ".player.is-buffering video"), "filter"),
  "Buffering video state must enable the blur.",
);
assert.ok(
  playerCss.includes("filter: blur(6px);"),
  "The paused/loading video blur must be visible.",
);
assert.ok(
  /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.player video,\s*\.player \.toggle-switch/.test(playerCss),
  "The video blur transition must respect reduced-motion preferences.",
);

// Apple-style activity indicator: the frame stays still while twelve spokes
// fade in turn around it.
const spinnerRule = readRule(playerCss, ".player .spinner");
const spinnerInnerRule = readRule(playerCss, ".player .spinner-inner");
const spinnerSpokeRule = readRule(playerCss, ".player .spinner-spoke");
assert.equal(spinnerRule.width, "44px");
assert.equal(spinnerRule.height, "44px");
assert.equal(spinnerRule.display, "grid");
assert.ok(!Object.hasOwn(spinnerRule, "animation"), "Outer loading frame must not rotate.");
assert.ok(!Object.hasOwn(spinnerRule, "border"), "The indicator has no ring around it.");
assert.equal(spinnerInnerRule.position, "absolute");
assert.equal(spinnerInnerRule.width, "100%");
assert.equal(spinnerInnerRule.height, "100%");
assert.equal(spinnerSpokeRule.animation, "spinner-spoke 1s linear infinite");
assert.ok(playerCss.includes("@keyframes spinner-spoke"));
assert.ok(/length: 12/.test(playerComponent), "The indicator has twelve spokes.");
assert.equal(
  (playerComponent.match(/className="spinner-spoke"/g) || []).length,
  2,
  "Loading and buffering states must both show the spoked indicator.",
);

const previewFrameRule = readRule(playerCss, ".hover-frame .crop");
const previewTimeRule = readRule(playerCss, ".hover-frame .preview-time");
const currentTimeChipRule = readRule(playerCss, ".now-chip");
const playerGlowRule = readRule(playerCss, ".ambient-glow");
const appGlowRule = readRule(ambientCss, ".ambient-stage");
const rootRule = readRule(foundation, "#root");
assert.equal(previewFrameRule["border-radius"], "8px");
assert.equal(previewTimeRule["border-radius"], "var(--radius-xs)");
assert.equal(currentTimeChipRule["border-radius"], "var(--radius-xs)");
assert.equal(playerGlowRule.position, "fixed");
assert.equal(playerGlowRule.left, "-72px");
assert.equal(playerGlowRule.top, "-72px");
assert.equal(playerGlowRule.width, "calc(100vw + 144px)");
assert.equal(playerGlowRule.height, "calc(100vh + 144px)");
assert.equal(playerGlowRule["z-index"], "-1");
assert.equal(rootRule.position, "relative");
assert.equal(rootRule.isolation, "isolate");
assert.ok(playerComponent.includes("createPortal(glowCanvas, glowPortalTarget)"));
assert.ok(playerComponent.includes('className="ambient-glow"'));
assert.equal(appGlowRule["mask-composite"], "intersect");
assert.ok(appGlowRule["mask-image"].includes("linear-gradient(to right"));
assert.ok(appGlowRule["mask-image"].includes("linear-gradient(to bottom"));
assert.ok(!appGlowRule["mask-image"].includes("radial-gradient"));

// Keep the in-player Cinematic light switch structurally identical to the
// canonical switch used by SettingsScreen/settings.css.
const appSwitchRule = readRule(settingsCss, ".toggle-switch");
const appSwitchOnRule = readRule(settingsCss, ".toggle-switch.is-on");
const appSwitchThumbRule = readRule(settingsCss, ".toggle-switch-thumb");
const appSwitchOnThumbRule = readRule(settingsCss, ".toggle-switch.is-on .toggle-switch-thumb");
const playerSwitchRule = readRule(playerCss, ".player .toggle-switch");
const cinematicSwitchTokens = readRule(playerCss, ".player .cinematic-option .toggle-switch");
const playerSwitchOnRule = readRule(playerCss, ".player .toggle-switch.is-on");
const playerSwitchThumbRule = readRule(playerCss, ".player .toggle-switch-thumb");
const playerSwitchOnThumbRule = readRule(playerCss, ".player .toggle-switch.is-on .toggle-switch-thumb");

assert.equal(cinematicSwitchTokens["--accent"], "#0a84ff");
assert.equal(cinematicSwitchTokens["--accent-contrast"], "#ffffff");

for (const property of ["display", "width", "height", "padding", "border", "background", "transition"]) {
  assert.equal(
    playerSwitchRule[property],
    appSwitchRule[property],
    "Player switch must match the app settings switch: " + property,
  );
}
for (const property of ["justify-content", "border-color", "background"]) {
  assert.equal(
    playerSwitchOnRule[property],
    appSwitchOnRule[property],
    "Player switch ON state must match the app settings switch: " + property,
  );
}
for (const property of ["display", "width", "height", "background", "transition"]) {
  assert.equal(
    playerSwitchThumbRule[property],
    appSwitchThumbRule[property],
    "Player switch thumb must match the app settings switch: " + property,
  );
}
assert.equal(playerSwitchOnThumbRule.background, appSwitchOnThumbRule.background);
assert.equal(playerSwitchOnThumbRule.transform, appSwitchOnThumbRule.transform, "Both switches slide the thumb the same distance.");
assert.equal(playerSwitchThumbRule["box-shadow"], appSwitchThumbRule["box-shadow"]);
assert.equal(playerSwitchRule["border-radius"], "var(--radius-pill)");
assert.equal(playerSwitchThumbRule["border-radius"], "50%");

// Keep the player toggle scoped while matching the canonical Settings switch.
const switchRule = readRule(playerCss, ".player .toggle-switch");
const switchThumbRule = readRule(playerCss, ".player .toggle-switch-thumb");
assert.equal(switchRule.width, "42px");
assert.equal(switchRule.height, "25px");
assert.equal(switchRule.padding, "0");
assert.equal(switchThumbRule.width, "21px");
assert.equal(switchThumbRule.height, "21px");
assert.ok(
  !/:dir\(\s*rtl\s*\)|\[\s*dir\s*=\s*["\']rtl["\']\s*\]/i.test(playerCss),
  "Player styles must not reintroduce RTL-specific overrides.",
);
assert.ok(
  !/^\s*direction\s*:/im.test(playerCss),
  "The player must inherit the existing document direction instead of forcing a new one.",
);
assert.ok(
  !/(^|\n)\s*\.toggle-switch\s*\{/m.test(playerCss),
  "Player switch rules must stay scoped to .player.",
);

// Generic foundation focus and scrollbar rules also affect player descendants.
// They are pinned in the same scoped token contract above.

// The body font/color are computed before descendants inherit them. Pin both
// directly on .player so changing root typography cannot leak into controls.
assert.equal(darkRule.color, "var(--text)");
assert.equal(
  darkRule["font-family"],
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", "IBM Plex Sans Arabic", Tahoma, Arial, sans-serif',
);

console.log(
  "Player design isolation passed: " +
    playerVariables.size +
    " stylesheet tokens are pinned in dark/light, with inherited player font and color isolated.",
);
