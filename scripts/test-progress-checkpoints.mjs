import assert from "node:assert/strict";
import test from "node:test";
import { ProgressCheckpoint } from "../src/lib/progress-checkpoint.ts";

test("saves checkpoints after five seconds of forward playback", () => {
  const checkpoint = new ProgressCheckpoint();
  checkpoint.reset(10);

  assert.equal(checkpoint.shouldSave(14.99), false);
  assert.equal(checkpoint.shouldSave(15), true);

  checkpoint.markSaved(15);
  assert.equal(checkpoint.shouldSave(19.99), false);
  assert.equal(checkpoint.shouldSave(20), true);
});

test("restarts the checkpoint baseline after a backward seek", () => {
  const checkpoint = new ProgressCheckpoint();
  checkpoint.reset(300);

  checkpoint.reset(80);
  assert.equal(checkpoint.shouldSave(84.99), false);
  assert.equal(checkpoint.shouldSave(85), true);
});

test("restarts the checkpoint baseline after a forward seek", () => {
  const checkpoint = new ProgressCheckpoint();
  checkpoint.reset(60);

  checkpoint.reset(240);
  assert.equal(checkpoint.shouldSave(244.99), false);
  assert.equal(checkpoint.shouldSave(245), true);
});

test("restarts the media-time baseline when a source switch returns to the start", () => {
  const checkpoint = new ProgressCheckpoint();
  checkpoint.reset(720);

  checkpoint.reset(0);
  assert.equal(checkpoint.shouldSave(4.99), false);
  assert.equal(checkpoint.shouldSave(5), true);
});

test("does not checkpoint while the media element is seeking", () => {
  const checkpoint = new ProgressCheckpoint();
  checkpoint.reset(30);

  assert.equal(checkpoint.shouldSave(40, true), false);
  assert.equal(checkpoint.shouldSave(35, false), true);
});

test("ignores invalid media positions", () => {
  const checkpoint = new ProgressCheckpoint();
  checkpoint.reset(0);

  assert.equal(checkpoint.shouldSave(Number.NaN), false);
  assert.equal(checkpoint.shouldSave(Number.POSITIVE_INFINITY), false);
});
