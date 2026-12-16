import { invoke } from "@tauri-apps/api/core";
import type { MusicSection, MusicTrack } from "./music-api";

/*
 * YouTube's search and charts, read with youtube.js from the same addresses
 * YouTube Music itself uses. Unlike the Data API there is no daily quota
 * shared by everyone using the app. The page can't reach youtube.com, so each
 * request goes through Rust, which only lets these few addresses through.
 *
 * Only lists come from here. The audio links youtube.js can get stop after
 * the first megabyte unless the app proves it is a browser, which it doesn't
 * try to: songs play in YouTube's own player (see youtube-player.ts).
 */

type Answer = { status: number; body: string };
type Item = {
  type: string;
  id?: string;
  title?: string;
  name?: string;
  duration?: { seconds?: number };
  artists?: { name: string }[];
  authors?: { name: string }[];
  author?: { name: string };
  album?: { name?: string };
  thumbnail?: { contents?: { url: string }[] };
  badges?: unknown;
};

const ANSWER_MS = 9_000;
/** Charts list Shorts too; a full song runs longer than this. */
const SHORTEST_SONG_S = 70;
const SONGS = 20;
const VIDEOS = 10;

async function throughRust(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = typeof input === "object" && "url" in input ? input : null;
  const headers = Object.fromEntries(new Headers(init?.headers ?? request?.headers));
  const body = typeof init?.body === "string" ? init.body : request ? await request.text() : "";
  const answer = await invoke<Answer>("music_youtube_request", { url: request?.url ?? String(input), headers, body });
  return new Response(answer.body, { status: answer.status, headers: { "content-type": "application/json" } });
}

async function open(country: string | undefined) {
  const { Innertube, Log } = await import("youtubei.js/web");
  Log.setLevel(Log.Level.NONE);
  return Innertube.create({
    // No player: nothing here plays, so none of YouTube's scripts are run.
    retrieve_player: false,
    generate_session_locally: true,
    lang: "en",
    ...(country ? { location: country } : {}),
    fetch: throughRust as typeof fetch,
  });
}

type Client = Awaited<ReturnType<typeof open>>;
let client: { country: string | undefined; ready: Promise<Client> } | null = null;

/** Countries YouTube Music turns every request from away (Syria, for one). */
const unknownCountries = new Set<string>();

async function ask<T>(from: string | undefined, question: (client: Client) => Promise<T>): Promise<T> {
  const country = from && unknownCountries.has(from) ? undefined : from;
  try {
    return await askFrom(country, question);
  } catch (error) {
    if (!country || !/status code 400\b/.test(String(error))) throw error;
    const answer = await askFrom(undefined, question);
    unknownCountries.add(country);
    return answer;
  }
}

async function askFrom<T>(country: string | undefined, question: (client: Client) => Promise<T>): Promise<T> {
  if (!client || client.country !== country) client = { country, ready: open(country) };
  const used = client;
  let timer: number | undefined;
  try {
    return await Promise.race([
      used.ready.then(question),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error("YouTube took too long to answer")), ANSWER_MS);
      }),
    ]);
  } catch (error) {
    // The next question starts over with a new session.
    if (client === used) client = null;
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const people = (item: Item) =>
  (item.artists?.length ? item.artists : item.authors?.length ? item.authors : item.author ? [item.author] : [])
    .map((person) => person.name).filter(Boolean).join(", ");

function toTrack(item: Item, song: boolean): MusicTrack | null {
  const title = item.title ?? item.name;
  if (!title || !item.id || !VIDEO_ID.test(item.id)) return null;
  const cover = song ? item.thumbnail?.contents?.[0]?.url : undefined;
  return {
    id: `youtube:${item.id}`,
    source: "youtube",
    title,
    artist: people(item),
    album: song ? item.album?.name ?? null : null,
    artwork: cover?.startsWith("https://")
      ? cover.replace(/=w\d+-h\d+/, "=w544-h544")
      : `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`,
    durationSeconds: item.duration?.seconds || null,
    fullLength: true,
    explicit: Array.isArray(item.badges) && item.badges.some((badge) => badge?.icon_type === "MUSIC_EXPLICIT_BADGE"),
    extra: null,
    anime: null,
    downloadable: false,
  };
}

/** Video titles hold the artist and words such as "Official Video"; Rust already knows how to part them. */
async function tidy(tracks: MusicTrack[]): Promise<MusicTrack[]> {
  if (!tracks.length) return tracks;
  const names = await invoke<[string, string][]>("music_youtube_names", {
    videos: tracks.map((track) => [track.title, track.artist]),
  });
  return tracks.map((track, at) => (names[at] ? { ...track, artist: names[at][0], title: names[at][1] } : track));
}

const key = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
function unique(tracks: MusicTrack[]): MusicTrack[] {
  const seen = new Set<string>();
  return tracks.filter((track) => {
    const name = `${key(track.title)}\u0000${key(track.artist)}`;
    if (seen.has(track.id) || seen.has(name)) return false;
    seen.add(track.id).add(name);
    return true;
  });
}

const present = (track: MusicTrack | null): track is MusicTrack => track !== null;

/** Songs first, with their albums and covers, then videos: live versions, covers and what has no album. */
export async function youTubeSearch(query: string, country?: string): Promise<MusicTrack[]> {
  const [songs, videos] = await ask(country, async (youTube) => {
    const [found, filmed] = await Promise.all([
      youTube.music.search(query, { type: "song" }),
      youTube.music.search(query, { type: "video" }),
    ]);
    return [found.songs?.contents ?? [], filmed.videos?.contents ?? []] as unknown as [Item[], Item[]];
  });
  const tracks = unique([
    ...songs.map((item) => toTrack(item, true)).filter(present).slice(0, SONGS),
    ...await tidy(videos.map((item) => toTrack(item, false)).filter(present).slice(0, VIDEOS)),
  ]);
  // Rows without one readable song: YouTube's layout changed.
  if (!tracks.length && songs.length + videos.length > 0) throw new Error("YouTube's answer couldn't be read");
  return tracks;
}

/** The charts a country may have, best first. */
const CHARTS = [/^Daily Top Music Videos/i, /^Top 100 (Songs|Music Videos)/i, /^Trending/i];

type Found = (country: string, list: string) => void;

async function chart(country: string, viewer: string | undefined, limit: number, found?: Found): Promise<MusicTrack[]> {
  const { items, list } = await ask(viewer, async (youTube) => {
    const page = await youTube.actions.execute("/browse", {
      browseId: "FEmusic_charts",
      client: "YTMUSIC",
      formData: { selectedValues: [country] },
      parse: true,
    });
    type Shelf = { contents: { id?: string; title?: { text?: string } }[] };
    const lists = ((page.contents_memo?.get("MusicCarouselShelf") ?? []) as unknown as Shelf[]).flatMap((shelf) => shelf.contents);
    const list = CHARTS.map((name) => lists.find((item) => item.id && name.test(item.title?.text ?? ""))).find(Boolean);
    if (!list?.id) throw new Error("YouTube has no chart here");
    const items = ((await youTube.music.getPlaylist(list.id)).contents ?? []) as unknown as Item[];
    return { items, list: list.id.replace(/^VL/, "") };
  });
  const tracks = items.map((item) => toTrack(item, false)).filter(present)
    .filter((track) => !track.durationSeconds || track.durationSeconds >= SHORTEST_SONG_S);
  if (!tracks.length) throw new Error("YouTube's chart couldn't be read");
  found?.(country, list);
  return unique(await tidy(tracks.slice(0, limit)));
}

/** The home page's two YouTube rows. A country without a chart gets the worldwide one. `found` is told each chart's playlist. */
export async function youTubeCharts(country?: string, found?: Found): Promise<MusicSection[]> {
  const region = country ?? "US";
  const [top, japan] = await Promise.all([
    chart(region, country, 30, found),
    region === "JP" ? [] : chart("JP", country, 20).catch(() => []),
  ]);
  return [
    { id: "top-tracks", title: "Top songs", tracks: top, stations: [] },
    { id: "popular-japan", title: "Popular in Japan", tracks: japan, stations: [] },
  ].filter((section) => section.tracks.length);
}
