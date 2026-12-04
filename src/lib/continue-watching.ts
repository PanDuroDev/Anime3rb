import { isEpisodeCompleted } from "./episode-progress.js";
import type { Progress } from "./api";
import {
  mediaIdentityFromUrl,
  mediaIdentityKey,
  normalizeMediaIdentity,
} from "./media-identity.ts";

const ANIME_SLUG_PATTERN = /^[a-z0-9-]+$/i;
const EPISODE_NUMBER_PATTERN = /^[0-9]+$/;

/** Backward-compatible Anime3rb title identity for existing deep links. */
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
  ) return null;

  const segments = parsed.pathname.split("/");
  if (
    segments.length !== 4 ||
    segments[0] !== "" ||
    segments[1] !== "episode" ||
    !ANIME_SLUG_PATTERN.test(segments[2]) ||
    !EPISODE_NUMBER_PATTERN.test(segments[3]) ||
    Number(segments[3]) < 1 ||
    Number(segments[3]) > 0xffff_ffff
  ) return null;

  return `https://anime3rb.com/titles/${segments[2].toLowerCase()}`;
}

export function progressWorkIdentityKey(entry: Pick<Progress, "url" | "providerId" | "mediaId" | "canonicalWorkId">): string {
  return mediaIdentityKey(entry, entry.url);
}

function providerWorkKey(entry: Pick<Progress, "url" | "providerId" | "mediaId">): string {
  return mediaIdentityKey({ ...entry, canonicalWorkId: undefined }, entry.url);
}

/**
 * Older rows carry only provider identity while newer rows for the same work
 * also carry a trusted canonical id. Learn each provider work's canonical id so
 * mixed rows still group together instead of splitting one show in two.
 */
function canonicalWorkLookup(entries: readonly Progress[]): Map<string, string> {
  const lookup = new Map<string, string>();
  for (const entry of entries) {
    const canonicalWorkId = normalizeMediaIdentity(entry, entry.url).canonicalWorkId;
    const key = providerWorkKey(entry);
    if (canonicalWorkId && !lookup.has(key)) lookup.set(key, canonicalWorkId);
  }
  return lookup;
}

function resolveWorkKey(entry: Progress, lookup: Map<string, string>): string {
  const canonicalWorkId = normalizeMediaIdentity(entry, entry.url).canonicalWorkId
    ?? lookup.get(providerWorkKey(entry));
  return canonicalWorkId
    ? JSON.stringify(["canonical-work", canonicalWorkId])
    : providerWorkKey(entry);
}

/**
 * Find every saved playback item represented by one work. Canonical external
 * IDs merge providers only when both records carry the same trusted identity.
 */
export function progressEntriesForAnime(
  entries: readonly Progress[],
  target: string | Progress,
): Progress[] {
  const targetUrl = typeof target === "string" ? target : target.url;
  const anchor = typeof target === "string"
    ? entries.find((entry) => entry.url === target)
    : target;
  const identity = normalizeMediaIdentity(
    anchor ?? mediaIdentityFromUrl(targetUrl),
    targetUrl,
  );
  const lookup = canonicalWorkLookup(entries);
  const canonicalWorkId = identity.canonicalWorkId
    ?? lookup.get(providerWorkKey({ ...identity, url: targetUrl }));
  const key = canonicalWorkId
    ? JSON.stringify(["canonical-work", canonicalWorkId])
    : mediaIdentityKey(identity, targetUrl);
  return entries.filter((entry) => resolveWorkKey(entry, lookup) === key);
}

/**
 * Keep the latest incomplete playback item for each work identity. Provider
 * records remain eligible even when their provider-specific URL is unknown to
 * the legacy route parser; route opening is handled by the provider route layer.
 */
export function latestContinueWatchingProgress(entries: readonly Progress[]): Progress[] {
  const latestByWork = new Map<string, { entry: Progress; index: number }>();
  const lookup = canonicalWorkLookup(entries);

  entries.forEach((entry, index) => {
    const key = resolveWorkKey(entry, lookup);
    const current = latestByWork.get(key);
    if (!current || entry.at > current.entry.at) {
      latestByWork.set(key, { entry, index });
    }
  });

  return Array.from(latestByWork.values())
    .sort((left, right) => right.entry.at - left.entry.at || left.index - right.index)
    .filter(({ entry }) =>
      !isEpisodeCompleted(entry.time, entry.duration, entry.manualWatched) &&
      (entry.time > 5 || entry.manualWatched === false)
    )
    .map(({ entry }) => entry);
}
