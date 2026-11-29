import type { Progress } from "./api";

const EPISODE_PATH = /^\\/episode\\/([a-z0-9-]+)\\/([1-9]\\d*)\\/?$/i;
const COMPLETION_RATIO = 0.92;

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
    parsed.port
  ) {
    return null;
  }

  const match = EPISODE_PATH.exec(parsed.pathname);
  if (!match || Number(match[2]) > 0xffff_ffff) return null;

  return `https://anime3rb.com/titles/${match[1].toLowerCase()}`;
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
      entry.time > 5 &&
      !(entry.duration > 0 && entry.time / entry.duration >= COMPLETION_RATIO)
    )
    .map(({ entry }) => entry);
}
