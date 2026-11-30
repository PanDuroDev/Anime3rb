import assert from "node:assert/strict";
import test from "node:test";
import {
  hasBufferAdvanced,
  shouldFailStalledSource,
  MEDIA_STALL_TIMEOUT_MS,
} from "../src/lib/media-stall.ts";

test("uses a longer no-progress window for stalled playback", () => {
  assert.equal(MEDIA_STALL_TIMEOUT_MS, 30_000);
});

test("detects meaningful forward buffer growth", () => {
  assert.equal(hasBufferAdvanced(0, 0.02), false);
  assert.equal(hasBufferAdvanced(0, 0.06), true);
  assert.equal(hasBufferAdvanced(120, 120.06), true);
});

test("ignores unchanged, backwards, and invalid buffer positions", () => {
  assert.equal(hasBufferAdvanced(10, 10), false);
  assert.equal(hasBufferAdvanced(10, 9), false);
  assert.equal(hasBufferAdvanced(Number.NaN, 20), false);
  assert.equal(hasBufferAdvanced(10, Number.POSITIVE_INFINITY), false);
});

test("fails only while playback is intended and the video is not paused", () => {
  assert.equal(shouldFailStalledSource(true, false, 2, 3), true);
  assert.equal(shouldFailStalledSource(false, false, 2, 3), false);
  assert.equal(shouldFailStalledSource(true, true, 2, 3), false);
  assert.equal(shouldFailStalledSource(true, false, 3, 3), false);
});
