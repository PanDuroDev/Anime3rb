import assert from "node:assert/strict";
import test from "node:test";
import { haloNeedsSeek, shouldGlow } from "../src/lib/ambient.ts";

test("the halo needs an enabled player with a loaded video outside fullscreen", () => {
  assert.equal(shouldGlow(true, true, false, false), true);
  assert.equal(shouldGlow(false, true, false, false), false);
  assert.equal(shouldGlow(true, false, false, false), false);
  assert.equal(shouldGlow(true, true, true, false), false);
  assert.equal(shouldGlow(true, true, false, true), false);
});

test("the halo seeks only past the drift threshold", () => {
  assert.equal(haloNeedsSeek(10, 11.4), false);
  assert.equal(haloNeedsSeek(10, 11.6), true);
  assert.equal(haloNeedsSeek(10, 8.6), false);
  assert.equal(haloNeedsSeek(10, 8.4), true);
  assert.equal(haloNeedsSeek(10, Number.NaN), false);
  assert.equal(haloNeedsSeek(0, 0), false);
});
