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

  checkpoint.markSaved(80);
  assert.equal(checkpoint.shouldSave(84.99), false);
  assert.equal(checkpoint.shouldSave(85), true);
});

test("restarts the checkpoint baseline after a forward seek", () => {
  const checkpoint = new ProgressCheckpoint();
  checkpoint.reset(60);

  checkpoint.markSaved(240);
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

test("uses the restored position as the baseline after a source switch", () => {
  const checkpoint = new ProgressCheckpoint();
  checkpoint.reset(720);

  checkpoint.reset(540);
  assert.equal(checkpoint.shouldSave(544.99), false);
  assert.equal(checkpoint.shouldSave(545), true);
});

test("does not checkpoint during a seek and waits five seconds after it completes", () => {
  const checkpoint = new ProgressCheckpoint();
  checkpoint.reset(30);

  checkpoint.reset(40);
  assert.equal(checkpoint.shouldSave(45, true), false);

  checkpoint.reset(40);
  assert.equal(checkpoint.shouldSave(44.99), false);
  assert.equal(checkpoint.shouldSave(45), true);
});

test("ignores invalid media positions", () => {
  const checkpoint = new ProgressCheckpoint();
  checkpoint.reset(0);

  assert.equal(checkpoint.shouldSave(Number.NaN), false);
  assert.equal(checkpoint.shouldSave(Number.POSITIVE_INFINITY), false);
});
