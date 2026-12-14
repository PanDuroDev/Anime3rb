import type { MediaKind } from "./providers";

// Kept local so strip-types scripts can import this module without resolving providers.
const CNO_PROVIDER_ID = "cno";
const TOPCINEMA_PROVIDER_ID = "topcinema";
const TOPCINEMA_HOSTS = ["topcineema.com", "www.topcineema.com", "topcinema.guru", "www.topcinema.guru"];
const TOPCINEMA_SLUG = /^[a-z0-9%._~-]{1,512}$/i;
/** Root paths on TopCinema that are listings, not posts. */
const TOPCINEMA_RESERVED = new Set(["movies", "series", "recent", "genre", "category", "page", "wp-content", "wp-json", "feed", "search", "tag", "author"]);
const REAL_PROVIDER_IDS = new Set(["anime3rb", CNO_PROVIDER_ID, TOPCINEMA_PROVIDER_ID]);

export type MediaIdentity = {
  providerId?: string;
  mediaId?: string;
  canonicalWorkId?: string;
};

export type PlaybackIdentity = MediaIdentity & {
  playbackItemId?: string;
  canonicalPlaybackItemId?: string;
};

export type ProgressIdentityFields = PlaybackIdentity & {
  mediaUrl?: string;
};

export type MediaSourceReference = {
  providerId: string;
  mediaId: string;
  url: string;
  canonicalWorkId?: string;
};

const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const IDENTITY_VALUE_MAX_LENGTH = 2048;

export function normalizeProviderId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return PROVIDER_ID_PATTERN.test(normalized) ? normalized : null;
}

function nonEmptyId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized.length > 0 && normalized.length <= IDENTITY_VALUE_MAX_LENGTH
    ? normalized
    : null;
}

export function mediaIdentityFromUrl(urlValue: string): Required<Pick<MediaIdentity, "providerId" | "mediaId">> & {
  playbackItemId?: string;
} {
  try {
    const url = new URL(urlValue);
    if (
      url.protocol === "https:" &&
      ["anime3rb.com", "www.anime3rb.com"].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.port
    ) {
      const title = url.pathname.match(/^\/titles\/([a-z0-9-]+)\/?$/i);
      const episode = url.pathname.match(/^\/episode\/([a-z0-9-]+)\/([0-9]+)\/?$/i);
      const slug = (title?.[1] ?? episode?.[1])?.toLowerCase();
      if (slug) {
        const mediaId = "anime3rb:" + slug;
        const episodeNumber = episode ? Number(episode[2]) : null;
        return {
          providerId: "anime3rb",
          mediaId,
          ...(episodeNumber !== null && Number.isSafeInteger(episodeNumber) && episodeNumber > 0
            ? { playbackItemId: mediaId + ":episode:unknown:" + episodeNumber }
            : {}),
        };
      }
    }
    if (
      url.protocol === "https:" &&
      url.hostname === "cno.to" &&
      !url.username &&
      !url.password &&
      !url.port
    ) {
      const work = url.pathname.match(/^\/(movie|tv)\/([0-9]{1,12})\/?$/i);
      const episode = url.pathname.match(/^\/tv\/([0-9]{1,12})\/([0-9]{1,6})\/([0-9]{1,6})\/?$/i);
      const kind = (work?.[1] ?? (episode ? "tv" : null))?.toLowerCase();
      const id = work?.[2] ?? episode?.[1];
      if (kind && id) {
        const mediaId = `${CNO_PROVIDER_ID}:${kind}:${id}`;
        const season = episode ? Number(episode[2]) : null;
        const number = episode ? Number(episode[3]) : null;
        return {
          providerId: CNO_PROVIDER_ID,
          mediaId,
          ...(season && number && Number.isSafeInteger(season) && Number.isSafeInteger(number)
            ? { playbackItemId: `${mediaId}:season:${season}:episode:${number}` }
            : {}),
        };
      }
    }
    if (
      url.protocol === "https:" &&
      TOPCINEMA_HOSTS.includes(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.port
    ) {
      // Mirrors `work_id` in src-tauri/src/providers/topcinema.rs.
      const path = url.pathname.replace(/^\/+|\/+$/g, "");
      const series = path.match(/^series\/([^/]+)$/i);
      const slug = series ? series[1] : path;
      if (
        TOPCINEMA_SLUG.test(slug) &&
        !slug.includes("/") &&
        (series || !TOPCINEMA_RESERVED.has(slug.toLowerCase()))
      ) {
        return {
          providerId: TOPCINEMA_PROVIDER_ID,
          mediaId: series ? `${TOPCINEMA_PROVIDER_ID}:series:${slug}` : `${TOPCINEMA_PROVIDER_ID}:${slug}`,
        };
      }
    }
  } catch {
    // Preserve legacy rows even when their old URL is no longer parseable.
  }

  return {
    providerId: "legacy",
    mediaId: "legacy:" + urlValue,
    playbackItemId: "legacy-item:" + urlValue,
  };
}

/**
 * The provider that serves a URL, or null for anything else. Requests for a
 * title or episode go to this provider, whatever is selected in Settings, so
 * a saved CNo or TopCinema item opens while Anime3rb is selected.
 */
/** Whether this build can open a saved item from this provider. */
export function isOpenableProvider(providerId: string | undefined): boolean {
  return !providerId || REAL_PROVIDER_IDS.has(providerId);
}

export function providerIdFromUrl(urlValue: string): string | null {
  const { providerId } = mediaIdentityFromUrl(urlValue);
  return REAL_PROVIDER_IDS.has(providerId) ? providerId : null;
}

export function normalizeMediaIdentity(
  identity: MediaIdentity | null | undefined,
  fallbackUrl: string,
): Required<Pick<MediaIdentity, "providerId" | "mediaId">> & Pick<MediaIdentity, "canonicalWorkId"> {
  const inferred = mediaIdentityFromUrl(fallbackUrl);
  const providerId = normalizeProviderId(identity?.providerId) ?? inferred.providerId;
  const mediaId = nonEmptyId(identity?.mediaId) ?? (
    providerId === inferred.providerId ? inferred.mediaId : providerId + ":" + fallbackUrl
  );
  const canonicalWorkId = nonEmptyId(identity?.canonicalWorkId) ?? undefined;
  return {
    providerId,
    mediaId,
    ...(canonicalWorkId ? { canonicalWorkId } : {}),
  };
}

export function normalizePlaybackIdentity(
  identity: PlaybackIdentity | null | undefined,
  fallbackUrl: string,
): Required<Pick<MediaIdentity, "providerId" | "mediaId">> &
  Pick<MediaIdentity, "canonicalWorkId"> &
  Required<Pick<PlaybackIdentity, "playbackItemId">> &
  Pick<PlaybackIdentity, "canonicalPlaybackItemId"> {
  const media = normalizeMediaIdentity(identity, fallbackUrl);
  const inferred = mediaIdentityFromUrl(fallbackUrl);
  const playbackItemId = nonEmptyId(identity?.playbackItemId) ??
    (media.providerId === inferred.providerId ? inferred.playbackItemId : undefined) ??
    "item:" + fallbackUrl;
  const canonicalPlaybackItemId = nonEmptyId(identity?.canonicalPlaybackItemId) ?? undefined;
  return {
    ...media,
    playbackItemId,
    ...(canonicalPlaybackItemId ? { canonicalPlaybackItemId } : {}),
  };
}

/**
 * A trusted external id may merge works from different providers. Display
 * titles and artwork are deliberately never used as cross-provider identity.
 */
export function canonicalWorkIdFromMetadata(
  metadata: { provider?: unknown; providerId?: unknown } | null | undefined,
): string | undefined {
  if (metadata?.provider !== "kitsu") return undefined;
  const id = nonEmptyId(metadata.providerId);
  return id ? "kitsu:" + id : undefined;
}

export function mediaIdentityKey(identity: MediaIdentity, fallbackUrl = ""): string {
  const normalized = normalizeMediaIdentity(identity, fallbackUrl);
  return normalized.canonicalWorkId
    ? JSON.stringify(["canonical-work", normalized.canonicalWorkId])
    : JSON.stringify(["provider-work", normalized.providerId, normalized.mediaId]);
}

export function playbackIdentityKey(identity: PlaybackIdentity, fallbackUrl = ""): string {
  const normalized = normalizePlaybackIdentity(identity, fallbackUrl);
  if (normalized.canonicalWorkId && normalized.canonicalPlaybackItemId) {
    return JSON.stringify([
      "canonical-playback",
      normalized.canonicalWorkId,
      normalized.canonicalPlaybackItemId,
    ]);
  }
  return JSON.stringify([
    "provider-playback",
    normalized.providerId,
    normalized.mediaId,
    normalized.playbackItemId,
  ]);
}

export function sameMediaIdentity(left: MediaIdentity, right: MediaIdentity): boolean {
  const leftIdentity = normalizeMediaIdentity(left, "");
  const rightIdentity = normalizeMediaIdentity(right, "");
  if (
    leftIdentity.canonicalWorkId &&
    rightIdentity.canonicalWorkId &&
    leftIdentity.canonicalWorkId === rightIdentity.canonicalWorkId
  ) return true;
  return leftIdentity.providerId === rightIdentity.providerId &&
    leftIdentity.mediaId === rightIdentity.mediaId;
}

export function mediaKindOrDefault(value: unknown): MediaKind {
  return value === "movie" || value === "series" || value === "anime" ? value : "anime";
}
