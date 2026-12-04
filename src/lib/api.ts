import { invoke } from "@tauri-apps/api/core";
import { upsertProgress } from "./progress-store";
import { filterFreeSources } from "./quality-sources.js";
import type { MediaKind, PlaybackItem, ProviderEntry } from "./providers";

export type Card = { name: string; url: string; image: string; episode?: number };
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
export type BrowseSelection = { genre: string | null; catalogType: string | null };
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
  nsfw?: boolean;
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
  /** Absent on older responses; those sources are treated as direct media. */
  target?: PlaybackTarget;
  mime?: string | null;
  headers?: Record<string, string>;
  referer?: string | null;
};
export type EpisodeData = { sources: Source[]; poster: string; thumbs: string; thumbnail_page: string };
export type ThumbnailData = { poster: string; thumbs: string };
export type AutoSkipRange = { start: number; end: number; kind: "opening" | "ending" };
export type Skips = {
  ranges: { start: number; end: number }[];
  /** Only unambiguous AniSkip OP/ED markers; mixed and recap markers are excluded. */
  autoRanges: AutoSkipRange[];
};

type RequestCacheEntry = { value: unknown; expiresAt: number };
const requestCache = new Map<string, RequestCacheEntry>();
const requestInflight = new Map<string, Promise<unknown>>();

function cachedRequest<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const cached = requestCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return Promise.resolve(cached.value as T);
  }
  if (cached) requestCache.delete(key);

  const pending = requestInflight.get(key);
  if (pending) return pending as Promise<T>;

  const request = load()
    .then((value) => {
      if (requestCache.size >= 120) {
        const oldest = requestCache.keys().next().value;
        if (oldest) requestCache.delete(oldest);
      }
      requestCache.set(key, { value, expiresAt: Date.now() + ttl });
      return value;
    })
    .finally(() => requestInflight.delete(key));

  requestInflight.set(key, request);
  return request;
}

export const providerRegistry = () => invoke<ProviderEntry[]>("provider_registry");

export const home = (provider?: string) =>
  cachedRequest(provider ? `home:${provider}` : "home", 5 * 60 * 1000, () =>
    invoke<Home>("home", provider ? { provider } : undefined)
  );
export const search = (query: string, provider?: string) =>
  cachedRequest(
    `${provider ? `${provider}:` : ""}search:${query.trim().toLocaleLowerCase()}`,
    5 * 60 * 1000,
    () => invoke<Card[]>("search", provider ? { query, provider } : { query })
  );
export const browseFilters = (provider?: string) =>
  cachedRequest(provider ? `browse-filters:${provider}` : "browse-filters", 60 * 60 * 1000, () =>
    invoke<BrowseFilterOptions>("browse_filters", provider ? { provider } : undefined)
  );
export const browse = (
  page: number,
  filters: BrowseSelection,
  sortValue: string | null = null,
  ascending: boolean | null = null,
  provider?: string,
) => {
  const { genre, catalogType } = filters;
  const key = `${provider ? `${provider}:` : ""}browse:${page}:${genre ?? ""}:${catalogType ?? ""}:${sortValue ?? "default"}:${ascending === null ? "default" : ascending}`;
  return cachedRequest(key, 15 * 60 * 1000, () =>
    invoke<BrowseResult>("browse", {
      page,
      genre,
      catalogType,
      sortValue,
      ascending,
      ...(provider ? { provider } : {}),
    })
  );
};
const animeCache = new Map<string, { data: Anime; expiresAt: number }>();
const animeRequests = new Map<string, Promise<Anime>>();
const ANIME_CACHE_TTL = 15 * 60 * 1000;

export function anime(url: string, provider?: string): Promise<Anime> {
  const key = provider ? `${provider}:${url}` : url;
  const cached = animeCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return Promise.resolve(cached.data);
  }
  if (cached) animeCache.delete(key);

  const pending = animeRequests.get(key);
  if (pending) return pending;

  const request = invoke<Anime>("anime", provider ? { url, provider } : { url })
    .then((data) => {
      if (animeCache.size >= 40) {
        const oldest = animeCache.keys().next().value;
        if (oldest) animeCache.delete(oldest);
      }
      animeCache.set(key, { data, expiresAt: Date.now() + ANIME_CACHE_TTL });
      return data;
    })
    .finally(() => animeRequests.delete(key));

  animeRequests.set(key, request);
  return request;
}

const fillerCache = new Map<string, { data: Record<number, FillerInfo>; expiresAt: number }>();
const fillerRequests = new Map<string, Promise<Record<number, FillerInfo>>>();
const FILLER_CACHE_TTL = 24 * 60 * 60 * 1000;

export const animeMetadata = (url: string, name: string, provider?: string) =>
  invoke<AnimeMetadata | null>("anime_metadata", {
    animeUrl: url,
    animeName: name,
    ...(provider ? { provider } : {}),
  });

export const animeSchedule = (url: string, name: string, today: string, provider?: string) =>
  cachedRequest(
    `${provider ? `${provider}:` : ""}anime-schedule:${url}:${today}`,
    15 * 60 * 1000,
    () =>
      invoke<AnimeSchedule>("anime_schedule", {
        animeUrl: url,
        animeName: name,
        today,
        ...(provider ? { provider } : {}),
      })
  );

export function fillerClassifications(
  animeUrl: string,
  animeName: string,
  provider?: string
): Promise<Record<number, FillerInfo>> {
  const key = provider ? `${provider}:${animeUrl}` : animeUrl;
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
    ...(provider ? { provider } : {}),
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
  const data = await invoke<EpisodeData>("episode", provider ? { url, provider } : { url });
  // Enforce the product policy even if a native response contains Premium entries.
  return { ...data, sources: filterFreeSources(data.sources) };
};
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
  const key = `${provider ? `${provider}:` : ""}${animeUrl}#${episodeNumber}`;
  if (episodeArtworkCache.has(key)) {
    return Promise.resolve(episodeArtworkCache.get(key) ?? "");
  }

  const pending = episodeArtworkRequests.get(key);
  if (pending) return pending;

  const request = invoke<string>("episode_catalog_thumbnail", {
    animeUrl,
    animeName,
    episodeNumber,
    ...(provider ? { provider } : {}),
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
    ...(provider ? { provider } : {}),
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
const wait = (milliseconds: number) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));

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

export type Progress = {
  url: string;
  name: string;
  anime: string;
  image: string;
  time: number;
  duration: number;
  at: number;
  /** Explicit user override; undefined keeps the automatic completion policy. */
  manualWatched?: boolean;
};

export const PROGRESS_STORAGE_KEY = "a3:progress";

const KEY = PROGRESS_STORAGE_KEY;

let progressCache: Progress[] = [];
let progressCacheLoaded = false;

const isProgressEntry = (value: unknown): value is Progress => {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Partial<Progress>;
  return (
    typeof entry.url === "string" &&
    typeof entry.name === "string" &&
    typeof entry.anime === "string" &&
    typeof entry.image === "string" &&
    typeof entry.time === "number" &&
    Number.isFinite(entry.time) &&
    typeof entry.duration === "number" &&
    Number.isFinite(entry.duration) &&
    typeof entry.at === "number" &&
    Number.isFinite(entry.at) &&
    (entry.manualWatched === undefined || typeof entry.manualWatched === "boolean")
  );
};

export const readProgress = (): Progress[] => {
  if (progressCacheLoaded) return progressCache;

  progressCacheLoaded = true;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) || "[]");
    progressCache = Array.isArray(stored) ? stored.filter(isProgressEntry) : [];
  } catch {
    // Storage may be unavailable or contain invalid JSON.
    progressCache = [];
  }
  return progressCache;
};

export const saveProgress = (entry: Progress) => {
  // Keep an independent resume point for every episode. The Continue Watching shelf
  // may group entries for display, but saving a new episode must not evict older records.
  progressCache = upsertProgress(readProgress(), entry);
  try {
    localStorage.setItem(KEY, JSON.stringify(progressCache));
  } catch {
    // Storage may be unavailable or full; keep the in-memory history for this session.
  }
};

/**
 * Apply an explicit watched/unwatched override to the existing episode record.
 * Playback position and every unrelated progress field remain untouched.
 */
export const setEpisodeManualWatched = (
  details: Pick<Progress, "url" | "name" | "anime" | "image">,
  watched: boolean
) => {
  const existing = readProgress().find((entry) => entry.url === details.url);
  saveProgress({
    ...(existing ?? {}),
    ...details,
    time: existing?.time ?? 0,
    duration: existing?.duration ?? 0,
    at: Date.now(),
    manualWatched: watched,
  });
};

export const removeProgress = (url: string) => {
  progressCache = readProgress().filter((item) => item.url !== url);
  try {
    localStorage.setItem(KEY, JSON.stringify(progressCache));
  } catch {
    // Storage may be unavailable or full; the UI still updates in memory.
  }
};

export const progressEntryFor = (url: string) => readProgress().find((item) => item.url === url);
export const progressFor = (url: string) => progressEntryFor(url)?.time || 0;
