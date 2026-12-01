import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [foundation, playerCss] = await Promise.all([
  readFile("src/styles/foundation.css", "utf8"),
  readFile("src/styles/player.css", "utf8"),
]);

function readRule(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[]\\]/g, "\\$&");
  const match = css.match(new RegExp("(?:^|\\n)\\s*" + escaped + "\\s*\\{([^{}]*)\\}", "m"));
  assert.ok(match, "Missing CSS rule: " + selector);

  const declarations = {};
  for (const declaration of match[1].replace(/\/\*[\s\S]*?\*\//g, "").split(";")) {
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    const name = declaration.slice(0, colon).trim();
    const value = declaration.slice(colon + 1).trim();
    if (name) declarations[name] = value;
  }
  return declarations;
}

// Contract copied from the pre-redesign foundation.css. The player must keep
// these exact effective tokens in both themes even as app-wide tokens evolve.
const darkTokens = {
  "--accent": "#2563eb",
  "--accent-contrast": "#dbeafe",
  "--accent-tint": "rgba(37, 99, 235, .16)",
  "--accent-tint-strong": "rgba(37, 99, 235, .28)",
  "--bg": "#0f0f0f",
  "--black": "#000000",
  "--line": "#2c2c2c",
  "--line-strong": "#3b3b3b",
  "--muted": "#a3a3a3",
  "--radius-md": "12px",
  "--radius-pill": "999px",
  "--radius-xs": "6px",
  "--scrollbar-thumb": "#454545",
  "--scrollbar-thumb-hover": "#666666",
  "--shadow-popover": "0 8px 24px rgba(0, 0, 0, .35)",
  "--soft": "#272727",
  "--text": "#f1f1f1",
  "--white": "#ffffff",
};

const lightTokens = {
  "--accent": "#2563eb",
  "--accent-contrast": "#ffffff",
  "--accent-tint": "rgba(37, 99, 235, .09)",
  "--accent-tint-strong": "rgba(37, 99, 235, .16)",
  "--bg": "#f4f6fa",
  "--black": "#000000",
  "--line": "#d8e0ea",
  "--line-strong": "#b8c4d3",
  "--muted": "#5d687b",
  "--radius-md": "12px",
  "--radius-pill": "999px",
  "--radius-xs": "6px",
  "--scrollbar-thumb": "#c2cbd7",
  "--scrollbar-thumb-hover": "#9eabba",
  "--shadow-popover": "0 8px 24px rgba(15, 23, 42, .14)",
  "--soft": "#e9edf3",
  "--text": "#172033",
  "--white": "#ffffff",
};

const playerVariables = new Set(
  [...playerCss.matchAll(/var\(\s*(--[\w-]+)/g)].map((match) => match[1]),
);

// The volume range owns this value locally; it is not an application theme token.
const volumeRule = readRule(playerCss, ".volume");
assert.equal(volumeRule["--volume-progress"], "100%");
playerVariables.delete("--volume-progress");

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
    "Dark player token drifted from its pre-redesign value: " + variable,
  );
}
for (const [variable, expected] of Object.entries(lightTokens)) {
  assert.equal(
    lightRule[variable],
    expected,
    "Light player token drifted from its pre-redesign value: " + variable,
  );
}

// Generic foundation focus and scrollbar rules also affect player descendants.
assert.equal(darkRule["--focus-ring"], undefined);
assert.equal(lightRule["--focus-ring"], undefined);
assert.match(foundation, /--focus-ring:\s*#93c5fd\s*;/);
assert.match(foundation, /--focus-ring:\s*#2563eb\s*;/);

// The body font/color are computed before descendants inherit them. Pin both
// directly on .player so changing root typography cannot leak into controls.
assert.equal(darkRule.color, "var(--text)");
assert.equal(
  darkRule["font-family"],
  '"Segoe UI", Tahoma, system-ui, sans-serif',
);

console.log(
  "Player design isolation passed: " +
    playerVariables.size +
    " stylesheet tokens are pinned in dark/light, with inherited player font and color isolated.",
);
