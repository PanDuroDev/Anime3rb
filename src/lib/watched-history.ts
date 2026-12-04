import { isEpisodeCompleted } from "./episode-progress.js";
import { canonicalAnimeUrlFromEpisode } from "./continue-watching";
import { normalizePlaybackIdentity, mediaIdentityKey, playbackIdentityKey } from "./media-identity";
import type { Progress } from "./api";

export type WatchedHistoryEntry = Progress & {
  animeUrl: string | null;
  episodeNumber: number | null;
  completed: boolean;
  progressPercent: number;
  workIdentityKey: string;
  playbackIdentityKey: string;
  manualWatched?: boolean;
};

/** Keep every playback record, including providers unsupported by legacy routes. */
export function watchedHistoryEntries(entries: readonly Progress[]): WatchedHistoryEntry[] {
  return entries
    .map((entry, index) => {
      const identity = normalizePlaybackIdentity(entry, entry.url);
      const animeUrl = canonicalAnimeUrlFromEpisode(entry.url);
      const episodeSegments = animeUrl ? new URL(entry.url).pathname.split("/") : [];
      const episodeNumber = episodeSegments.length
        ? Number(episodeSegments[episodeSegments.length - 1])
        : null;
      const manualWatched = typeof entry.manualWatched === "boolean"
        ? entry.manualWatched
        : undefined;
      const completed = manualWatched ?? isEpisodeCompleted(entry.time, entry.duration);
      const progressPercent = completed
        ? 100
        : Number.isFinite(entry.duration) && entry.duration > 0
          ? Math.round(Math.min(100, Math.max(0, (entry.time / entry.duration) * 100)))
          : 0;

      return {
        ...entry,
        ...identity,
        animeUrl,
        episodeNumber,
        completed,
        progressPercent,
        workIdentityKey: mediaIdentityKey(identity, entry.url),
        playbackIdentityKey: playbackIdentityKey(identity, entry.url),
        manualWatched,
        index,
      };
    })
    .sort((left, right) => right.at - left.at || left.index - right.index)
    .map(({ index: _index, ...entry }) => entry);
}
