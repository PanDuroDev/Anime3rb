import { invoke } from "@tauri-apps/api/core";
import { unframe, type MusicTrack } from "./music-api";

/*
 * yt-dlp. On computers Rust runs the program itself (src-tauri/src/music/
 * ytdlp.rs). On Android it runs inside the app (src-tauri/android/YtDlp.kt)
 * and answers the page, which hands the answer to the same Rust code.
 * When to use it is decided in youtube-provider.ts only.
 */

type Kind = "search" | "playlist" | "audio";

declare global {
  interface Window {
    __kuroganeYtdlp?: (id: number, answer: string) => void;
  }
}

/** The first answer on a phone also starts Python. */
const ANSWER_MS = 60_000;
const waiting = new Map<number, (answer: string) => void>();
let asked = 0;

const onAndroid = () => (typeof window === "undefined" ? undefined : window.Anime3rbAndroid?.ytdlp);

function askAndroid<T>(kind: Kind, value: string): Promise<T> {
  window.__kuroganeYtdlp ??= (id, answer) => waiting.get(id)?.(answer);
  const id = (asked += 1);
  return new Promise<T>((resolve, reject) => {
    const end = (finish: () => void) => {
      window.clearTimeout(timer);
      waiting.delete(id);
      finish();
    };
    const timer = window.setTimeout(() => end(() => reject(new Error("yt-dlp took too long"))), ANSWER_MS);
    waiting.set(id, (text) => end(() => {
      try {
        const answer = JSON.parse(text) as T & { error?: string };
        if (answer.error) reject(new Error(answer.error));
        else resolve(answer);
      } catch (error) {
        reject(error);
      }
    }));
    if (!window.Anime3rbAndroid!.ytdlp!(id, kind, value)) end(() => reject(new Error("yt-dlp is busy")));
  });
}

async function list(kind: "search" | "playlist", value: string): Promise<MusicTrack[]> {
  if (!onAndroid()) return invoke<MusicTrack[]>("music_ytdlp_list", { kind, value });
  const { entries } = await askAndroid<{ entries: unknown[] }>(kind, value);
  return invoke<MusicTrack[]>("music_ytdlp_tracks", { entries });
}

export const ytdlpSearch = (query: string) => list("search", query);
export const ytdlpPlaylist = (id: string) => list("playlist", id);

/** The whole song. */
export async function ytdlpAudio(track: Pick<MusicTrack, "id">): Promise<Blob> {
  try {
    return await fetchAudio(track);
  } catch (error) {
    // Some addresses YouTube gives are cut short; a second one seldom is.
    if (!/at this address/.test(String(error))) throw error;
    return fetchAudio(track);
  }
}

async function fetchAudio(track: Pick<MusicTrack, "id">): Promise<Blob> {
  const url = onAndroid() ? (await askAndroid<{ url: string }>("audio", track.id.slice("youtube:".length))).url : null;
  return unframe(await invoke<ArrayBuffer>("music_youtube_audio", { id: track.id, url }), "audio");
}
