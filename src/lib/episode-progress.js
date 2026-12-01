export const EPISODE_COMPLETION_RATIO = 0.92;
export const EPISODE_COMPLETION_END_SECONDS = 15;

/**
 * Uses one completion rule across progress UI and player resume behavior.
 * An episode is complete at 92% progress or within the final 15 seconds
 * after playback has advanced beyond the five-second start guard.
 */
export function isEpisodeCompleted(time, duration, manualWatched) {
  if (typeof manualWatched === "boolean") return manualWatched;

  if (
    !Number.isFinite(time) ||
    !Number.isFinite(duration) ||
    time < 0 ||
    duration <= 0
  ) {
    return false;
  }

  return (
    time >= duration * EPISODE_COMPLETION_RATIO ||
    (time > 5 && duration - time <= EPISODE_COMPLETION_END_SECONDS)
  );
}

/** Resume only meaningful positions that are not already considered complete. */
export function shouldResumeEpisode(time, duration, manualWatched) {
  if (manualWatched === true) return false;

  return (
    Number.isFinite(time) &&
    time > 5 &&
    Number.isFinite(duration) &&
    duration > 0 &&
    (manualWatched === false || !isEpisodeCompleted(time, duration))
  );
}
