import assert from "node:assert/strict";
import {
  EPISODE_COMPLETION_END_SECONDS,
  EPISODE_COMPLETION_RATIO,
  isEpisodeCompleted,
  shouldResumeEpisode,
} from "../src/lib/episode-progress.js";

// The shared percentage boundary is inclusive.
assert.equal(EPISODE_COMPLETION_RATIO, 0.92);
assert.equal(isEpisodeCompleted(919.999, 1000), false);
assert.equal(isEpisodeCompleted(920, 1000), true);

// Explicit manual status overrides automatic completion in both directions.
assert.equal(isEpisodeCompleted(10, 1000, true), true);
assert.equal(isEpisodeCompleted(920, 1000, false), false);
assert.equal(isEpisodeCompleted(0, 0, true), true);
assert.equal(isEpisodeCompleted(0, 0, false), false);
assert.equal(isEpisodeCompleted(920, 1000, undefined), true);

// The final-15-second boundary is inclusive, even before the percentage rule.
assert.equal(EPISODE_COMPLETION_END_SECONDS, 15);
assert.equal(isEpisodeCompleted(84.999, 100), false);
assert.equal(isEpisodeCompleted(85, 100), true);

// A short clip must not look watched before meaningful playback progress.
assert.equal(isEpisodeCompleted(0, 10), false);
assert.equal(isEpisodeCompleted(5, 10), false);
assert.equal(isEpisodeCompleted(5.001, 10), true);
assert.equal(shouldResumeEpisode(5.001, 10), false);

// The player follows the exact same completion decision as the UI.
assert.equal(shouldResumeEpisode(50, 100), true);
assert.equal(shouldResumeEpisode(84.999, 100), true);
assert.equal(shouldResumeEpisode(85, 100), false);
assert.equal(shouldResumeEpisode(920, 1000), false);
assert.equal(shouldResumeEpisode(920, 1000, false), true);
assert.equal(shouldResumeEpisode(920, 1000, true), false);
assert.equal(shouldResumeEpisode(5, 100), false);
assert.equal(shouldResumeEpisode(5.001, 100), true);

// Invalid or unavailable media metadata must never mark an episode complete
// or produce a resumable position.
for (const [time, duration] of [
  [-1, 100],
  [10, 0],
  [10, -1],
  [Number.NaN, 100],
  [10, Number.NaN],
  [Number.POSITIVE_INFINITY, 100],
  [10, Number.POSITIVE_INFINITY],
]) {
  assert.equal(isEpisodeCompleted(time, duration), false);
  assert.equal(shouldResumeEpisode(time, duration), false);
}

console.log("Episode completion policy tests passed.");
