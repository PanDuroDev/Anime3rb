import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const finishCss = readFileSync("src/styles/finish/macos-finish.css", "utf8");

it("keeps the storage-full notice above the phone bottom navigation", () => {
  const selector = '.app[data-shell="phone"] .storage-full-notice';
  const start = finishCss.indexOf(selector);
  expect(start, `Missing CSS selector: ${selector}`).toBeGreaterThanOrEqual(0);
  const open = finishCss.indexOf("{", start);
  const close = finishCss.indexOf("}", open);
  expect(close).toBeGreaterThan(open);
  expect(finishCss.slice(open + 1, close)).toContain(
    "bottom: calc(var(--bottom-nav-height) + env(safe-area-inset-bottom) + var(--space-3));",
  );
});
