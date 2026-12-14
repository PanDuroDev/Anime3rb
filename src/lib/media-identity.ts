import type { MediaKind } from "./providers";
import { PROVIDER_DEFINITIONS, providerIdentityFromUrl } from "./provider-definitions.ts";

const REAL_PROVIDER_IDS = new Set(PROVIDER_DEFINITIONS.map((definition) => definition.id));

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
    const identity = providerIdentityFromUrl(new URL(urlValue));
    if (identity) return identity;
  } catch {
    // Preserve legacy rows even when their old URL is no longer parseable.
  }

  return {
    providerId: "legacy",
    mediaId: "legacy:" + urlValue,
    playbackItemId: "legacy-item:" + urlValue,
  };
}

/** Whether this build can open a saved item from this provider. */
export function isOpenableProvider(providerId: string | undefined): boolean {
  return !providerId || REAL_PROVIDER_IDS.has(providerId);
}

/**
 * The provider that serves a URL, or null for anything else. Requests for a
 * title or episode go to this provider, whatever is selected in Settings, so
 * a saved item from another provider still opens.
 */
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
