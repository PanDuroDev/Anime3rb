import { isEpisodeCompleted } from "./episode-progress.js";
import type { Progress } from "./api";

const ANIME_SLUG_PATTERN = /^[a-z0-9-]+$/i;
const EPISODE_NUMBER_PATTERN = /^[0-9]+$/;

/**
 * Build a stable anime identity from a validated Anime3rb episode URL.
 * Host aliases and slug casing are normalized so the same title cannot occupy
 * multiple Continue Watching cards.
 */
export function canonicalAnimeUrlFromEpisode(episodeUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(episodeUrl);
  } catch {
    return null;
  }

  if (
    parsed.protocol !== "https:" ||
    !["anime3rb.com", "www.anime3rb.com"].includes(parsed.hostname) ||
    parsed.username ||
    parsed.password ||
    parsed.port ||
    parsed.href.includes("#")
  ) {
    return null;
  }

  const segments = parsed.pathname.split("/");
  if (
    segments.length !== 4 ||
    segments[0] !== "" ||
    segments[1] !== "episode" ||
    !ANIME_SLUG_PATTERN.test(segments[2]) ||
    !EPISODE_NUMBER_PATTERN.test(segments[3]) ||
    Number(segments[3]) < 1 ||
    Number(segments[3]) > 0xffff_ffff
  ) {
    return null;
  }

  return `https://anime3rb.com/titles/${segments[2].toLowerCase()}`;
}

/**
 * Find every saved episode represented by one Continue Watching card.
 * Removing a grouped anime card must not expose an older episode as a fallback.
 */
export function progressEntriesForAnime(
  entries: readonly Progress[],
  episodeUrl: string
): Progress[] {
  const animeUrl = canonicalAnimeUrlFromEpisode(episodeUrl);
  return entries.filter((entry) =>
    animeUrl
      ? canonicalAnimeUrlFromEpisode(entry.url) === animeUrl
      : entry.url === episodeUrl
  );
}

/**
 * Keep the newest saved episode for each anime, then decide whether that anime
 * belongs on the shelf. Selecting before filtering is important: a completed
 * newest episode must hide the anime instead of exposing an older episode.
 *
 * The input order is retained as a tie-breaker for equal timestamps because
 * saveProgress prepends the most recently updated record.
 */
export function latestContinueWatchingProgress(entries: readonly Progress[]): Progress[] {
  const latestByAnime = new Map<string, { entry: Progress; index: number }>();

  entries.forEach((entry, index) => {
    const animeUrl = canonicalAnimeUrlFromEpisode(entry.url);
    if (!animeUrl) return;

    const current = latestByAnime.get(animeUrl);
    if (!current || entry.at > current.entry.at) {
      latestByAnime.set(animeUrl, { entry, index });
    }
  });

  return Array.from(latestByAnime.values())
    .sort((left, right) => right.entry.at - left.entry.at || left.index - right.index)
    .filter(({ entry }) =>
      !isEpisodeCompleted(entry.time, entry.duration, entry.manualWatched) &&
      (entry.time > 5 || entry.manualWatched === false)
    )
    .map(({ entry }) => entry);
}
