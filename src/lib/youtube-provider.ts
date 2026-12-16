import { invoke } from "@tauri-apps/api/core";
import type { MusicHome, MusicSearchResult, MusicSection, MusicTrack } from "./music-api";
import { youTubeCharts, youTubeSearch } from "./youtube-source";
import { ytdlpAudio, ytdlpPlaylist, ytdlpSearch } from "./ytdlp";

/*
 * Everything the app gets from YouTube is decided here, so its tools never
 * work on the same thing at once. Each has its own job:
 *
 *   youtube.js  lists: search and charts
 *   yt-dlp      sound; and lists when youtube.js fails
 *   Data API    lists when both fail (100 searches a day for everyone)
 *
 * A list is asked of one tool at a time, in that order. One that fails at a
 * job is left out of it for a while instead of holding up every question.
 * Each song is fetched once, however many parts of the app want it.
 */

type Tool = "youtube.js" | "yt-dlp" | "Data API";
type Job = "search" | "charts" | "sound";

const REST_MS = 5 * 60 * 1000;
const resting = new Map<string, number>();
const rests = (job: Job, tool: Tool) => (resting.get(`${job}:${tool}`) ?? 0) > Date.now();
const rest = (job: Job, tool: Tool) => resting.set(`${job}:${tool}`, Date.now() + REST_MS);

/** Not a fault: the program is on its way, or this device never has it. */
const notReady = (error: unknown) => /being downloaded|is busy/.test(String(error));

async function firstOf<T>(job: Job, ways: [Tool, () => Promise<T>][]): Promise<T> {
  let failure: unknown = new Error("YouTube isn't answering");
  for (const [tool, ask] of ways) {
    if (rests(job, tool)) continue;
    try {
      return await ask();
    } catch (error) {
      failure = error;
      console.warn(`${tool} could not do YouTube's ${job}`, error);
      if (!notReady(error) && navigator.onLine !== false) rest(job, tool);
    }
  }
  throw failure;
}

/** "Try again" asks every tool again. */
export const wakeYouTube = () => resting.clear();

export const searchYouTube = (query: string, country?: string): Promise<MusicTrack[]> =>
  firstOf("search", [
    ["youtube.js", () => youTubeSearch(query, country)],
    ["yt-dlp", () => ytdlpSearch(query)],
    ["Data API", async () => {
      const found = await invoke<MusicSearchResult>("music_search", { query, source: "youtube", countryCode: country ?? null });
      if (found.unavailable.includes("youtube")) throw new Error("The Data API didn't answer");
      return found.tracks;
    }],
  ]);

/* The chart's playlist stays the same from day to day, so yt-dlp can read it
   once youtube.js has found it. */
const CHART_KEY = "music-youtube-chart-list";
const chartLists = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(CHART_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
};
function rememberChart(country: string, list: string) {
  try {
    localStorage.setItem(CHART_KEY, JSON.stringify({ ...chartLists(), [country]: list }));
  } catch {
    // yt-dlp simply can't help with this chart.
  }
}

export const chartsFromYouTube = (country?: string): Promise<MusicSection[]> =>
  firstOf("charts", [
    ["youtube.js", () => youTubeCharts(country, rememberChart)],
    ["yt-dlp", async () => {
      const list = chartLists()[country ?? "US"];
      if (!list) throw new Error("No chart is known yet");
      const tracks = await ytdlpPlaylist(list);
      if (!tracks.length) throw new Error("The chart is empty");
      return [{ id: "top-tracks", title: "Top songs", tracks, stations: [] }];
    }],
    ["Data API", async () => {
      const home = await invoke<MusicHome>("music_youtube_charts", { countryCode: country ?? null });
      if (home.unavailable.length) throw new Error("The Data API didn't answer");
      return home.sections;
    }],
  ]);

/* ------------------------------------------------------------------ sound */

/** Songs kept in memory: this one, the next and the last. */
const KEPT_SONGS = 3;
/** One song may be missing; two in a row means yt-dlp itself is in trouble. */
const FAILURES_ALLOWED = 2;
const kept = new Map<string, Blob>();
const fetching = new Map<string, Promise<Blob>>();
let failures = 0;

/** Whether yt-dlp may be asked for a song now. */
export const soundAvailable = () => !rests("sound", "yt-dlp");
/** Whether the song can start at once. */
export const soundReady = (id: string) => kept.has(id);

export function youTubeSound(track: Pick<MusicTrack, "id">): Promise<Blob> {
  const { id } = track;
  const ready = kept.get(id);
  if (ready) {
    // Used again: the last to be let go.
    kept.delete(id);
    kept.set(id, ready);
    return Promise.resolve(ready);
  }
  const running = fetching.get(id);
  if (running) return running;
  if (!soundAvailable()) return Promise.reject(new Error("yt-dlp isn't working at the moment"));
  const request = ytdlpAudio(track).then((song) => {
    failures = 0;
    kept.set(id, song);
    for (const old of [...kept.keys()].slice(0, -KEPT_SONGS)) kept.delete(old);
    return song;
  }, (error: unknown) => {
    if (!notReady(error) && navigator.onLine !== false && (failures += 1) >= FAILURES_ALLOWED) {
      failures = 0;
      rest("sound", "yt-dlp");
    }
    throw error;
  }).finally(() => fetching.delete(id));
  fetching.set(id, request);
  return request;
}

/**
 * Fetches a song before its turn, unless the connection is metered. False
 * while yt-dlp has another song to get: ask again later.
 */
export function prepareSound(track: Pick<MusicTrack, "id">): boolean {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  if (connection?.saveData || soundReady(track.id) || fetching.has(track.id) || !soundAvailable()) return true;
  if (fetching.size) return false;
  youTubeSound(track).catch((error: unknown) => console.warn("The next song isn't ready", error));
  return true;
}
