import { cleanSearchText } from "./search-text";
import { invoke } from "@tauri-apps/api/core";
import { createProgressStore, type StoredProgress, type ProgressStorage } from "./progress-store";
import { filterFreeSources } from "./quality-sources.js";
import { readBackupConsistentValue } from "./backup-transaction.ts";
import { ACCOUNT_CHANGE_EVENT, getAccountStorage, getCurrentAccountId } from "./accounts";
import type { AudioTrack, MediaKind, PlaybackItem, ProviderEntry, ProviderHealth, SubtitleTrack, Transcript } from "./providers";
import { downloadedEpisode } from "./episode-downloads";
import { cachedRequest, heldRequest, primeRequest } from "./request-cache";
import { providerIdFromUrl } from "./media-identity";
import { providerDefinition } from "./provider-definitions";
import {
  DEFAULT_PROVIDER_ID,
  getSelectedProvider,
  isSearchProviderEnabled,
  resolveProvider,
  setSelectedProvider,
} from "./provider-selection";
import { wait } from "./values.ts";

export type Card = {
  name: string;
  url: string;
  image: string;
  episode?: number;
  providerId?: string;
  mediaId?: string;
  canonicalWorkId?: string;
  playbackItemId?: string;
};
export type BrowseSortOption = { value: string; label: string };
export type BrowseResult = {
  items: Card[];
  sortOptions: BrowseSortOption[];
  selectedSort: string | null;
  ascending: boolean | null;
};
export type Rail = { title: string; items: Card[] };
export type Home = { rails: Rail[]; warnings?: string[] };
export type BrowseFilterOption = { value: string; label: string };
export type BrowseFilterOptions = { genres: BrowseFilterOption[]; types: BrowseFilterOption[] };
export type BrowseSelection = { genre: string | null; catalogType: string | null; sort?: string | null };
export type FillerStatus = "filler" | "mixed" | "anime-canon" | "canon" | "disputed";
export type FillerInfo = {
  status: FillerStatus;
  sources: string[];
  sourceCount?: number;
  note?: string;
};
export type Episode = {
  id?: string;
  number: number;
  name: string;
  url: string;
  seasonId?: string | null;
  seasonNumber?: number | null;
  seasonTitle?: string | null;
  filler?: FillerInfo;
};
export type Season = {
  id: string;
  number: number;
  title: string;
  episodes: Episode[];
};
export type MaturityRating = {
  value: string;
  region: string | null;
  source: string;
  sourceId: string;
};
export type AnimeMetadata = {
  year: number | null;
  season: string | null;
  studio: string | null;
  status: string | null;
  /** Kitsu averageRating uses a 0–100 scale. */
  score: number | null;
  provider: string;
  providerId: string;
  ageRating?: string | null;
  maturityRating?: MaturityRating | null;
  /** Null or absent means the source did not provide an explicit NSFW flag. */
  nsfw?: boolean | null;
  /** Kitsu's English synopsis, used when the provider description is not English. */
  synopsis?: string | null;
  /** Kitsu poster (media.kitsu.app), used when the provider's cover cannot load. */
  poster?: string | null;
  /** Kitsu wide cover art (media.kitsu.app), used as the home spotlight backdrop. */
  banner?: string | null;
};
export type ScheduledEpisode = {
  id: string;
  number: number | null;
  title: string | null;
  airDate: string;
};
export type AnimeSchedule = {
  matched: boolean;
  providerUrl: string | null;
  episodes: ScheduledEpisode[];
};
export type Anime = {
  /** Stable provider-namespaced identity and normalized media kind. */
  id?: string;
  provider?: string;
  kind?: MediaKind;
  title?: string;
  name: string;
  url: string;
  image: string;
  description: string;
  genres: string[];
  episodes: Episode[];
  seasons?: Season[];
  playbackItem?: PlaybackItem | null;
  metadata?: AnimeMetadata | null;
  related?: Card[];
};
export type PlaybackTarget =
  | { type: "direct"; url: string }
  | { type: "embed"; url: string; provider: string };

export type Source = {
  label: string;
  res: number | null;
  premium: boolean;
  /** Legacy alias retained for existing callers and persisted fixtures. */
  src: string;
  /** Provider/server identity for an individual playback offer. Optional for legacy payloads. */
  providerId?: string;
  serverId?: string;
  serverName?: string;
  /** Absent on older responses; those sources are treated as direct media. */
  target?: PlaybackTarget;
  mime?: string | null;
  headers?: Record<string, string>;
  referer?: string | null;
  subtitles?: SubtitleTrack[];
  audioTracks?: AudioTrack[];
  transcript?: Transcript | null;
  /** HLS that must load through the Rust `stream_media` command. */
  proxied?: boolean;
};
export type EpisodeData = {
  sources: Source[];
  poster: string;
  thumbs: string;
  thumbnail_page: string;
  transcript?: Transcript | null;
};
export type ThumbnailData = { poster: string; thumbs: string };
export type AutoSkipRange = { start: number; end: number; kind: "opening" | "ending" };
export type Skips = {
  ranges: { start: number; end: number }[];
  /** Only unambiguous AniSkip OP/ED markers; mixed and recap markers are excluded. */
  autoRanges: AutoSkipRange[];
};

export const providerRegistry = () => invoke<ProviderEntry[]>("provider_registry");
/**
 * The registry, read once and shared by every screen. A failed read is not
 * kept, so the next caller asks again.
 */
let registryRequest: Promise<ProviderEntry[]> | null = null;
export function loadProviderRegistry(): Promise<ProviderEntry[]> {
  registryRequest ??= Promise.resolve().then(providerRegistry).then(
    (entries) => (Array.isArray(entries) ? entries : []),
    (error: unknown) => {
      registryRequest = null;
      throw error;
    },
  );
  return registryRequest;
}
/** Forgets the shared registry read (tests). */
export function resetProviderRegistryCache() {
  registryRequest = null;
}
export const providerHealth = () => invoke<ProviderHealth[]>("provider_health");

/** Never keep a saved provider that this build no longer registers. */
export async function reconcileProviderSelection() {
  try {
    const providers = await providerRegistry();
    if (!providers.some((provider) => provider.id === getSelectedProvider())) {
      setSelectedProvider(DEFAULT_PROVIDER_ID);
    }
  } catch {
    // Registry unavailable; keep the current selection.
  }
}

const HOME_TTL = 5 * 60 * 1000;
const BROWSE_TTL = 15 * 60 * 1000;
const FILTERS_TTL = 60 * 60 * 1000;

export const home = (provider?: string) => {
  const providerId = resolveProvider(provider);
  return cachedRequest(`home:${providerId}`, HOME_TTL, () =>
    invoke<Home>("home", { provider: providerId })
  );
};
export const search = (query: string, provider?: string) => {
  const providerId = resolveProvider(provider);
  const text = cleanSearchText(query);
  const cnoFallbackEnabled = isSearchProviderEnabled("cno");
  return cachedRequest(
    `${providerId}:search:${text.toLowerCase()}:cno-${cnoFallbackEnabled}`,
    5 * 60 * 1000,
    () => invoke<Card[]>("search", { query: text, provider: providerId, cnoFallbackEnabled })
  );
};
export const browseFilters = (provider?: string) => {
  const providerId = resolveProvider(provider);
  return cachedRequest(`browse-filters:${providerId}`, FILTERS_TTL, () =>
    invoke<BrowseFilterOptions>("browse_filters", { provider: providerId })
  );
};
const browseKey = (
  providerId: string,
  page: number,
  { genre, catalogType }: BrowseSelection,
  sortValue: string | null,
  ascending: boolean | null,
) => `${providerId}:browse:${page}:${genre ?? ""}:${catalogType ?? ""}:${sortValue ?? "default"}:${ascending === null ? "default" : ascending}`;
export const browse = (
  page: number,
  filters: BrowseSelection,
  sortValue: string | null = null,
  ascending: boolean | null = null,
  provider?: string,
) => {
  const { genre, catalogType } = filters;
  const providerId = resolveProvider(provider);
  return cachedRequest(browseKey(providerId, page, filters, sortValue, ascending), BROWSE_TTL, () =>
    invoke<BrowseResult>("browse", {
      page,
      genre,
      catalogType,
      sortValue,
      ascending,
      provider: providerId,
    })
  );
};
/** One of Home's requests: what `home`, `browseFilters` or `browse` asks for on its first page. */
export type HomeRequest =
  | { kind: "home" }
  | { kind: "browseFilters" }
  | { kind: "browse"; filters: BrowseSelection; sortValue?: string | null; ascending?: boolean | null };

/**
 * What these requests answered last time, from memory or from the device, so
 * Home has something to show before the provider answers. One that is still
 * fresh also answers the request itself, and nothing is downloaded.
 */
export async function keptAnswers(requests: readonly HomeRequest[]): Promise<unknown[]> {
  const provider = resolveProvider();
  const plans = requests.map((request) => {
    if (request.kind === "home") return { key: `home:${provider}`, ttl: HOME_TTL, ask: { kind: request.kind, provider } };
    if (request.kind === "browseFilters") {
      return { key: `browse-filters:${provider}`, ttl: FILTERS_TTL, ask: { kind: request.kind, provider } };
    }
    const { filters, sortValue = null, ascending = null } = request;
    return {
      key: browseKey(provider, 1, filters, sortValue, ascending),
      ttl: BROWSE_TTL,
      ask: { kind: request.kind, provider, genre: filters.genre, catalogType: filters.catalogType, sortValue, ascending },
    };
  });
  const answers: unknown[] = plans.map(({ key }) => heldRequest(key) ?? null);
  const missing = plans.filter((_, index) => answers[index] === null);
  if (!missing.length) return answers;
  try {
    const kept = await invoke<Array<{ age: number; value: unknown } | null>>("kept_catalog", {
      requests: missing.map(({ ask }) => ask),
    });
    missing.forEach((plan, index) => {
      const answer = kept?.[index];
      if (!answer) return;
      primeRequest(plan.key, answer.value, plan.ttl, answer.age);
      answers[plans.indexOf(plan)] = answer.value;
    });
  } catch {
    // Nothing kept: Home waits for the provider, as on the first start.
  }
  return answers;
}

/** An explicit provider wins, then the provider the URL belongs to, then Settings. */
function providerForUrl(url: string, provider?: string): string {
  return provider?.trim() || providerIdFromUrl(url) || resolveProvider();
}

export function anime(url: string, provider?: string): Promise<Anime> {
  const providerId = providerForUrl(url, provider);
  return cachedRequest(`${providerId}:anime:${url}`, 15 * 60 * 1000, () =>
    invoke<Anime>("anime", { url, provider: providerId })
  );
}
const fillerCache = new Map<string, { data: Record<number, FillerInfo>; expiresAt: number }>();
const fillerRequests = new Map<string, Promise<Record<number, FillerInfo>>>();
const FILLER_CACHE_TTL = 24 * 60 * 60 * 1000;

export const animeMetadata = (url: string, name: string, provider?: string) => {
  const providerId = providerForUrl(url, provider);
  const normalizedName = name.trim().toLocaleLowerCase();
  return cachedRequest(
    `${providerId}:anime-metadata:${url}:${normalizedName}`,
    15 * 60 * 1000,
    () => invoke<AnimeMetadata | null>("anime_metadata", {
      animeUrl: url,
      animeName: name,
      provider: providerId,
    }),
  );
};

export const animeSchedule = (url: string, name: string, today: string, provider?: string) => {
  const providerId = providerForUrl(url, provider);
  return cachedRequest(
    `${providerId}:anime-schedule:${url}:${today}`,
    15 * 60 * 1000,
    () =>
      invoke<AnimeSchedule>("anime_schedule", {
        animeUrl: url,
        animeName: name,
        today,
        provider: providerId,
      })
  );
};

export function fillerClassifications(
  animeUrl: string,
  animeName: string,
  providerArg?: string
): Promise<Record<number, FillerInfo>> {
  const provider = providerForUrl(animeUrl, providerArg);
  const key = `${provider}:${animeUrl}`;
  const cached = fillerCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return Promise.resolve(cached.data);
  }
  if (cached) fillerCache.delete(key);

  const pending = fillerRequests.get(key);
  if (pending) return pending;

  const request = invoke<Record<number, FillerInfo>>("filler_classifications", {
    animeUrl,
    animeName,
    provider,
  })
    .then((data) => {
      if (fillerCache.size >= 40) {
        const oldest = fillerCache.keys().next().value;
        if (oldest) fillerCache.delete(oldest);
      }
      fillerCache.set(key, { data, expiresAt: Date.now() + FILLER_CACHE_TTL });
      return data;
    })
    .finally(() => fillerRequests.delete(key));

  fillerRequests.set(key, request);
  return request;
}
export const episode = async (url: string, provider?: string): Promise<EpisodeData> => {
  const kept = await downloadedEpisode(url);
  if (kept) return kept;
  const providerId = providerForUrl(url, provider);
  const data = await invoke<EpisodeData>("episode", { url, provider: providerId });
  // Enforce the product policy even if a native response contains Premium entries.
  const sources = filterFreeSources(data.sources).map((source) => ({
    ...source,
    providerId: providerId ?? source.providerId ?? "anime3rb",
  }));
  return { ...data, sources };
};

/** Fetch a validated provider-supplied subtitle and normalize SRT/VTT to WebVTT. */
export const loadSubtitleTrack = (track: SubtitleTrack, provider?: string): Promise<string> =>
  invoke<string>("subtitle_track", {
    url: track.url,
    format: track.format ?? "vtt",
    provider: resolveProvider(provider),
  });
export const thumbnailInfo = (url: string, provider?: string) =>
  invoke<ThumbnailData>("thumbnail_info", provider ? { url, provider } : { url });
const episodeArtworkCache = new Map<string, string>();
const episodeArtworkRequests = new Map<string, Promise<string>>();

export function episodeCatalogThumbnail(
  animeUrl: string,
  animeName: string,
  episodeNumber: number,
  provider?: string
): Promise<string> {
  const providerId = provider?.trim() || DEFAULT_PROVIDER_ID;
  if (providerDefinition(providerId)?.anime !== true) return Promise.resolve("");

  const key = `${providerId}:${animeUrl}#${episodeNumber}`;
  if (episodeArtworkCache.has(key)) {
    return Promise.resolve(episodeArtworkCache.get(key) ?? "");
  }

  const pending = episodeArtworkRequests.get(key);
  if (pending) return pending;

  const request = invoke<string>("episode_catalog_thumbnail", {
    animeUrl,
    animeName,
    episodeNumber,
    provider: providerId,
  })
    .then((image) => {
      // Cache empty results too, so a missing upstream image does not trigger another lookup
      // every time the user scrolls away and back.
      if (episodeArtworkCache.size >= 600) episodeArtworkCache.clear();
      episodeArtworkCache.set(key, image || "");
      return image || "";
    })
    .finally(() => episodeArtworkRequests.delete(key));

  episodeArtworkRequests.set(key, request);
  return request;
}
export const skips = (title: string, episode: number, length: number, provider?: string) =>
  invoke<Skips>("skips", {
    title,
    episode,
    length,
    provider: resolveProvider(provider),
  });

export const formatTime = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
};

export type Cue = { start: number; end: number; file: string; x: number; y: number; w: number; h: number };

/** Parse WebVTT sprite references in the form `file#xywh=x,y,w,h`. */
export function parseCueVtt(text: string, sourceUrl: string): Cue[] {
  const cues: Cue[] = [];
  const timestamp = /^(\d{1,}:\d{2}(?::\d{2})?\.\d{3})\s*-->\s*(\d{1,}:\d{2}(?::\d{2})?\.\d{3})/;
  for (const block of text.replace(/^\uFEFF/, "").split(/\r?\n\s*\r?\n/)) {
    const lines = block.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const timeLine = lines.find((line) => timestamp.test(line));
    if (!timeLine) continue;
    const times = timeLine.match(timestamp);
    const reference = lines.find((line) => line.includes("#xywh="));
    if (!times || !reference) continue;
    const [file, coordinates] = reference.split("#xywh=");
    const values = coordinates?.split(",").map(Number);
    if (!file || !values || values.length !== 4 || values.some((value) => !Number.isFinite(value))) continue;
    const [x, y, w, h] = values;
    if (w <= 0 || h <= 0) continue;
    try {
      cues.push({ start: toSeconds(times[1]), end: toSeconds(times[2]), file: new URL(file, sourceUrl).toString(), x, y, w, h });
    } catch { continue; }
  }
  return cues.sort((a, b) => a.start - b.start);
}

const cueCache = new Map<string, Cue[]>();
const cueRequests = new Map<string, Promise<Cue[]>>();

export async function loadCues(url: string): Promise<Cue[]> {
  if (!url) return [];
  const cached = cueCache.get(url);
  if (cached) return cached;
  const pending = cueRequests.get(url);
  if (pending) return pending;

  const request = (async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const text = await invoke<string>("thumbnail_vtt", { url });
        const cues = parseCueVtt(text, url);
        if (cues.length) {
          // Keep only a small number of episode sheets in memory.
          if (cueCache.size >= 30) {
            const oldest = cueCache.keys().next().value;
            if (oldest) cueCache.delete(oldest);
          }
          cueCache.set(url, cues);
          return cues;
        }
      } catch {
        // The CDN can briefly fail; retry below instead of permanently disabling previews.
      }
      if (attempt < 2) await wait(attempt === 0 ? 250 : 700);
    }
    return [];
  })().finally(() => {
    cueRequests.delete(url);
  });

  cueRequests.set(url, request);
  return request;
}

const toSeconds = (stamp: string) => {
  const parts = stamp.split(":").map(Number);
  return parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
};

export type Progress = StoredProgress;

export const PROGRESS_STORAGE_KEY = "a3:progress";

const progressStores = new Map<string, ReturnType<typeof createProgressStore>>();
function progressStoreFor(accountId = getCurrentAccountId()) {
  const existing = progressStores.get(accountId);
  if (existing) return existing;
  const scoped = getAccountStorage(accountId);
  const storage: ProgressStorage = {
    getItem(key) {
      try {
        return readBackupConsistentValue(scoped, key);
      } catch {
        // A damaged import journal must not read as "no history": fall back
        // to the stored value itself rather than an empty store.
        return scoped.getItem(key);
      }
    },
    setItem(key, value) {
      scoped.setItem(key, value);
    },
  };
  const store = createProgressStore(storage);
  progressStores.set(accountId, store);
  if (typeof window !== "undefined") {
    const profileKey = "a3:account:" + accountId + ":progress";
    const refresh = (event?: StorageEvent) => {
      if (event && event.key !== profileKey && event.key !== "a3:accounts" && event.key !== null) return;
      store.refresh();
      window.dispatchEvent(new Event("anime3rb:progress-change"));
    };
    window.addEventListener("storage", refresh);
    window.addEventListener(ACCOUNT_CHANGE_EVENT, () => refresh());
  }
  return store;
}
export const readProgress = (accountId?: string): Progress[] => progressStoreFor(accountId).read();
export const saveProgress = (entry: Progress, accountId?: string) => progressStoreFor(accountId).save(entry);

export const setEpisodeManualWatched = (
  details: Pick<Progress, "url" | "name" | "anime" | "image"> &
    Partial<Pick<Progress, "providerId" | "mediaId" | "canonicalWorkId" | "playbackItemId" | "canonicalPlaybackItemId" | "mediaUrl">>,
  watched: boolean,
  accountId?: string,
) => {
  const store = progressStoreFor(accountId);
  const existing = store.find(details.url, details);
  store.save({
    ...(existing ?? {}),
    ...details,
    time: existing?.time ?? 0,
    duration: existing?.duration ?? 0,
    at: Date.now(),
    manualWatched: watched,
  });
};

/**
 * Takes a list, so it can't be handed to `forEach`: a Set passes each value
 * twice, and the second one was read as the profile. Nothing was removed, and
 * cards taken off Continue watching were back at the next start.
 */
export const removeProgress = (urls: readonly string[], accountId?: string) => progressStoreFor(accountId).remove(urls);

export const progressEntryFor = (
  url: string,
  identity?: Pick<Progress, "providerId" | "mediaId" | "canonicalWorkId" | "playbackItemId" | "canonicalPlaybackItemId" | "mediaUrl">,
) => progressStoreFor().find(url, identity);

export const progressFor = (
  url: string,
  identity?: Pick<Progress, "providerId" | "mediaId" | "canonicalWorkId" | "playbackItemId" | "canonicalPlaybackItemId" | "mediaUrl">,
) => progressEntryFor(url, identity)?.time || 0;
