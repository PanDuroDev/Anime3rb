import { isEpisodeCompleted } from "./episode-progress.js";
import { canonicalAnimeUrlFromEpisode } from "./continue-watching";
import type { Progress } from "./api";

type ProgressWithManualStatus = Progress & { manualWatched?: boolean };

export type WatchedHistoryEntry = Progress & {
  animeUrl: string | null;
  episodeNumber: number | null;
  completed: boolean;
  progressPercent: number;
  manualWatched?: boolean;
};

/**
 * Return every saved episode, newest activity first. Unlike Continue Watching,
 * history never groups by anime or removes completed entries.
 */
export function watchedHistoryEntries(
  entries: readonly Progress[],
): WatchedHistoryEntry[] {
  return entries
    .map((entry, index) => {
      const saved = entry as ProgressWithManualStatus;
      const animeUrl = canonicalAnimeUrlFromEpisode(entry.url);
      const episodeSegments = animeUrl ? new URL(entry.url).pathname.split("/") : [];
      const episodeNumber = episodeSegments.length
        ? Number(episodeSegments[episodeSegments.length - 1])
        : null;
      const manualWatched = typeof saved.manualWatched === "boolean"
        ? saved.manualWatched
        : undefined;
      const completed = manualWatched ?? isEpisodeCompleted(entry.time, entry.duration);
      const progressPercent = completed
        ? 100
        : Number.isFinite(entry.duration) && entry.duration > 0
          ? Math.round(Math.min(100, Math.max(0, (entry.time / entry.duration) * 100)))
          : 0;

      return {
        ...entry,
        animeUrl,
        episodeNumber,
        completed,
        progressPercent,
        manualWatched,
        index,
      };
    })
    .sort((left, right) => right.at - left.at || left.index - right.index)
    .map(({ index: _index, ...entry }) => entry);
}
