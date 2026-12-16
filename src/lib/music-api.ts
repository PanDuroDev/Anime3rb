import { Channel, invoke } from "@tauri-apps/api/core";
import { cachedRequest, expireRequest } from "./request-cache";
import { cleanSearchText } from "./search-text";
import { youTubeCharts, youTubeSearch } from "./youtube-source";

/** Where a song comes from. */
export type MusicSource = "youtube" | "audius" | "animethemes" | "local";
/** Every source a saved song can come from; songs from any other are dropped. */
export const MUSIC_SOURCES: readonly MusicSource[] = ["youtube", "audius", "animethemes", "local"];

export type MusicTrack = {
  id: string;
  source: MusicSource;
  title: string;
  artist: string;
  album?: string | null;
  artwork?: string | null;
  durationSeconds?: number | null;
  /** Whether the whole song plays (every current source does). */
  fullLength: boolean;
  explicit: boolean;
  /** A short label such as "OP1 · Naruto". */
  extra?: string | null;
  anime?: string | null;
  /** The source itself offers the song as a download. */
  downloadable?: boolean;
};

export type MusicStation = {
  id: string;
  name: string;
  country?: string | null;
  countryCode?: string | null;
  tags: string[];
  artwork?: string | null;
  codec?: string | null;
  bitrate?: number | null;
  url: string;
};

export type MusicSection = { id: string; title: string; tracks: MusicTrack[]; stations: MusicStation[] };
export type MusicHome = { sections: MusicSection[]; unavailable: string[] };
export type MusicSearchResult = { tracks: MusicTrack[]; stations: MusicStation[]; unavailable: string[] };
export type MusicStream = { url: string; fullLength: boolean; mime?: string | null };
/** A word or syllable of a line, with its own times. */
export type LyricWord = { startMs: number; endMs: number; text: string };
/** `words`, when the song is timed word by word, join to exactly `text`. */
export type LyricLine = { timeMs: number; text: string; endMs?: number | null; words?: LyricWord[] };
export type MusicLyrics = {
  synced?: LyricLine[] | null;
  plain?: string | null;
  instrumental: boolean;
  /** The length of the recording the lyrics were timed to. */
  durationSeconds?: number | null;
  /** From another version of the song, such as the original of a remix. */
  otherVersion?: boolean;
};

export type MusicSearchSource = Exclude<MusicSource, "local"> | "radio";

/** Something the music player can play: a song or a live station. */
export type PlayableItem =
  | { kind: "track"; track: MusicTrack }
  | { kind: "station"; station: MusicStation };

export const SOURCE_LABELS: Record<MusicSource | "radio", string> = {
  youtube: "YouTube",
  audius: "Audius",
  animethemes: "AnimeThemes",
  local: "On this device",
  radio: "Radio",
};

export const itemId = (item: PlayableItem) => (item.kind === "track" ? item.track.id : item.station.id);
export const itemTitle = (item: PlayableItem) => (item.kind === "track" ? item.track.title : item.station.name);
export const itemSubtitle = (item: PlayableItem) =>
  item.kind === "track"
    ? item.track.artist
    : [item.station.country, ...item.station.tags.slice(0, 2)].filter(Boolean).join(" · ") || "Live radio";
export const itemArtwork = (item: PlayableItem) =>
  (item.kind === "track" ? item.track.artwork : item.station.artwork) ?? null;

/** The visitor's country, as the system locale gives it ("SA" for ar-SA). */
export function localeCountryCode(): string | undefined {
  const locales = typeof navigator === "undefined" ? [] : [...(navigator.languages ?? []), navigator.language];
  for (const locale of locales) {
    const region = locale?.split(/[-_]/)[1];
    if (region && /^[A-Za-z]{2}$/.test(region)) return region.toUpperCase();
  }
  return undefined;
}

/* What this webview can play. AnimeThemes serves Ogg Vorbis only, which
   Safari's engine (macOS and iOS) may not play; WebView2 and Android can't
   play HLS radio, which Safari's engine plays natively. */
let support: { ogg: boolean; hls: boolean } | null = null;
function playback() {
  if (support) return support;
  const probe = typeof document === "undefined" ? null : document.createElement("audio");
  const can = (type: string) => !!probe?.canPlayType?.(type);
  support = { ogg: can('audio/ogg; codecs="vorbis"'), hls: can("application/vnd.apple.mpegurl") };
  return support;
}
export function resetPlaybackSupport() {
  support = null;
}

export const UNSUPPORTED_THEMES = "AnimeThemes (its Ogg audio doesn't play on this device)";

export function playableTracks(tracks: MusicTrack[]): MusicTrack[] {
  return playback().ogg ? tracks : tracks.filter((track) => track.source !== "animethemes");
}

export function playableStations(stations: MusicStation[]): MusicStation[] {
  if (playback().hls) return stations;
  return stations.filter((station) => !/hls/i.test(station.codec ?? "") && !/\.m3u8(?:$|\?)/i.test(station.url));
}

function withPlayable<T extends { unavailable: string[] }>(result: T, tracks: MusicTrack[]): string[] {
  const hidden = tracks.some((track) => track.source === "animethemes") && !playback().ogg;
  return hidden && !result.unavailable.includes(UNSUPPORTED_THEMES) ? [...result.unavailable, UNSUPPORTED_THEMES] : result.unavailable;
}

/* YouTube's charts from the last time it answered, for when none of the ways
   to ask it work; the songs may still play. */
const CHARTS_KEY = "music-youtube-charts";
const CHARTS_KEPT_MS = 7 * 24 * 60 * 60 * 1000;
const isChart = (section: MusicSection) =>
  section.tracks.length > 0 && section.tracks.every((track) => track.source === "youtube");

export function withSavedCharts(home: MusicHome, country: string, now = Date.now()): MusicHome {
  try {
    if (!home.unavailable.includes("youtube")) {
      const sections = home.sections.filter(isChart);
      if (sections.length) localStorage.setItem(CHARTS_KEY, JSON.stringify({ at: now, country, sections }));
      return home;
    }
    const saved = JSON.parse(localStorage.getItem(CHARTS_KEY) ?? "null") as { at: number; country: string; sections: MusicSection[] } | null;
    if (!saved || saved.country !== country || !(now - saved.at < CHARTS_KEPT_MS) || !Array.isArray(saved.sections)) return home;
    const charts = saved.sections.filter((section) => Array.isArray(section.tracks) && Array.isArray(section.stations) && isChart(section));
    const missing = charts.filter((chart) => !home.sections.some((section) => section.id === chart.id));
    if (!missing.length) return home;
    return {
      sections: [...missing, ...home.sections],
      unavailable: home.unavailable.filter((source) => source !== "youtube"),
    };
  } catch {
    return home;
  }
}

/** An answer with a source missing is asked for again soon. */
const freshFor = (full: number) => (answer: { unavailable: string[] }) => (answer.unavailable.length ? 60 * 1000 : full);

const without = (what: string) => (error: unknown) => {
  console.warn(`youtube.js could not get ${what}`, error);
  return null;
};

/** YouTube's charts through youtube.js; Rust asks the Data API when that fails. */
async function fetchHome(country: string | undefined): Promise<MusicHome> {
  const ask = (skipYoutube: boolean) => invoke<MusicHome>("music_home", { countryCode: country ?? null, skipYoutube });
  const [home, charts] = await Promise.all([ask(true), youTubeCharts(country).catch(without("the charts"))]);
  return charts ? { ...home, sections: [...charts, ...home.sections] } : ask(false);
}

/** youtube.js first; when it fails, Rust tries yt-dlp and then the Data API. */
async function fetchSearch(query: string, source: MusicSearchSource | undefined): Promise<MusicSearchResult> {
  const country = localeCountryCode();
  const ask = (from: MusicSearchSource | null, skipYoutube: boolean) =>
    invoke<MusicSearchResult>("music_search", { query, source: from, countryCode: country ?? null, skipYoutube });
  if (!query || (source && source !== "youtube")) return ask(source ?? null, false);
  const none: MusicSearchResult = { tracks: [], stations: [], unavailable: [] };
  const fromYouTube = async (): Promise<MusicSearchResult> => {
    const tracks = await youTubeSearch(query, country).catch(without("songs"));
    if (tracks) return { ...none, tracks };
    const found = await ask("youtube", false);
    if (source || !found.unavailable.includes("youtube")) return found;
    // Without YouTube, Audius still has full songs.
    const audius = await ask("audius", false);
    return { ...audius, unavailable: [...found.unavailable, ...audius.unavailable] };
  };
  const [songs, rest] = await Promise.all([fromYouTube(), source ? none : ask(null, true)]);
  return {
    tracks: [...songs.tracks, ...rest.tracks],
    stations: rest.stations,
    unavailable: [...songs.unavailable, ...rest.unavailable],
  };
}

/** Asks every source again, for "Try again". */
export function refreshMusicHome(countryCode = localeCountryCode()) {
  expireRequest(`music:home:${countryCode ?? ""}`);
  return musicHome(countryCode);
}

export const musicHome = (countryCode = localeCountryCode()) =>
  cachedRequest(`music:home:${countryCode ?? ""}`, freshFor(10 * 60 * 1000), () =>
    fetchHome(countryCode),
  ).then((answer): MusicHome => {
    const home = withSavedCharts(answer, countryCode ?? "");
    const sections = home.sections
      .map((section) => ({ ...section, tracks: playableTracks(section.tracks), stations: playableStations(section.stations) }))
      .filter((section) => section.tracks.length + section.stations.length > 0);
    return { sections, unavailable: withPlayable(home, home.sections.flatMap((section) => section.tracks)) };
  });

export const musicSearch = (query: string, source?: MusicSearchSource) => {
  const text = cleanSearchText(query);
  return cachedRequest(`music:search:${source ?? "all"}:${text.toLowerCase()}`, freshFor(30 * 60 * 1000), () =>
    fetchSearch(text, source),
  ).then((result): MusicSearchResult => ({
    tracks: playableTracks(result.tracks),
    stations: playableStations(result.stations),
    unavailable: withPlayable(result, result.tracks),
  }));
};

/** Stream URLs are signed and expire, so they are never cached. */
export const musicStream = (track: Pick<MusicTrack, "id" | "title" | "anime">) =>
  invoke<MusicStream>("music_stream", { id: track.id, title: track.title, anime: track.anime ?? null });

/** A YouTube song as a file, for when YouTube's player refuses it. Computers only. */
export const musicYouTubeAudio = async (track: Pick<MusicTrack, "id">) =>
  unframe(await invoke<ArrayBuffer>("music_youtube_audio", { id: track.id }), "audio");

export const musicLyrics = (track: MusicTrack) =>
  cachedRequest(`music:lyrics:${track.id}`, 60 * 60 * 1000, () =>
    invoke<MusicLyrics | null>("music_lyrics", {
      title: track.title,
      artist: track.artist,
      album: track.album ?? null,
      durationSeconds: track.durationSeconds ?? null,
    }),
  );

export const musicAnimeThemes = (title: string) =>
  cachedRequest(`music:anime-themes:${title.toLowerCase()}`, 60 * 60 * 1000, () =>
    invoke<MusicTrack[]>("music_anime_themes", { title }),
  ).then(playableTracks);

/** Bytes from Rust arrive framed: one length byte, the MIME type, the content. */
export function unframe(answer: ArrayBuffer, kind: "image" | "audio"): Blob {
  const framed = new Uint8Array(answer);
  const mimeLength = framed[0] ?? 0;
  const mime = new TextDecoder().decode(framed.subarray(1, 1 + mimeLength));
  if (!mime.startsWith(kind + "/") || framed.length <= 1 + mimeLength) throw new Error("Invalid " + kind);
  return new Blob([framed.subarray(1 + mimeLength)], { type: mime });
}

export const musicImageBlob = async (url: string) => unframe(await invoke<ArrayBuffer>("music_image", { url }), "image");
export const musicImage = async (url: string) => URL.createObjectURL(await musicImageBlob(url));

export type DownloadProgress = { received: number; total: number | null };

/** The song's file, from a source that offers it as a download. */
export async function musicDownload(track: MusicTrack, onProgress: (progress: DownloadProgress) => void): Promise<{ file: Blob }> {
  const channel = new Channel<DownloadProgress>();
  channel.onmessage = onProgress;
  const answer = await invoke<ArrayBuffer>("music_download", { id: track.id, title: track.title, anime: track.anime ?? null, onProgress: channel });
  return { file: unframe(answer, "audio") };
}

export function formatTime(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "–:––";
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}
