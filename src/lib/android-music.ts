import { readAccent } from "../components/music/MusicArt";
import { onFloatingIslandChange, readFloatingIslandPreference, wantsFloatingIsland } from "./floating-island";
import { lyricRows, lyricsMismatch, lyricsOffset, onLyricsOffsetChange } from "./lyrics-timing";
import { itemArtwork, itemId, itemSubtitle, itemTitle, type MusicLyrics } from "./music-api";
import { songLyrics } from "./music-downloads";
import { musicArtUrl } from "./music-library";
import {
  currentItem,
  currentTime,
  cycleRepeat,
  getMusicPlayerState,
  hasNext,
  isLive,
  needsScreen,
  next,
  pauseMusic,
  previous,
  seek,
  setExpanded,
  stopMusic,
  subscribeMusicPlayer,
  togglePlay,
  toggleShuffle,
} from "./music-player";

/*
 * Music that plays on when the app leaves the screen on Android, with the
 * system's own controls (src-tauri/android/MusicService.kt). Android's WebView
 * has no media session, so the app is told that something changed and reads
 * the song from here. The same song feeds the island it draws over other apps
 * (FloatingIsland.kt), with the lyrics' times, so this page needn't wake for
 * every line.
 */

/** The cover's size in the notification, in pixels. */
const ART_SIZE = 320;
const ACCENT_SIZE = 24;
/** Further than this from where the clock should be, the song was moved. */
const JUMP_SECONDS = 1.5;

type MusicNow = {
  id: string;
  title: string;
  artist: string;
  album: string;
  /** A JPEG in base64. */
  art: string | null;
  playing: boolean;
  live: boolean;
  hasNext: boolean;
  shuffle: boolean;
  repeat: "off" | "all" | "one";
  /** The island over other apps is wanted. */
  island: boolean;
  /** The cover's colour, as "hsl(210 80% 66%)". */
  accent: string | null;
  /** The sung lines, for the island; an empty one is a rest. */
  lines: { at: number; text: string }[];
  /** Milliseconds. */
  position: number;
  duration: number;
};

declare global {
  interface Window {
    __anime3rbMusic?: { state: () => MusicNow | null; run: (action: string, position: number) => void; wantsIsland: () => boolean };
  }
}

/** Lines change a little early, as on the player's own page. */
const LINE_LEAD_MS = 250;

let art: { src: string; data: string | null; accent: string | null } | null = null;
let words: { id: string; lyrics: MusicLyrics | null } | null = null;

function sungLines(id: string): MusicNow["lines"] {
  const lyrics = words?.id === id ? words.lyrics : null;
  if (!lyrics?.synced?.length) return [];
  const offset = lyricsOffset(id);
  if (offset === undefined && lyricsMismatch(lyrics, getMusicPlayerState().duration)) return [];
  return lyricRows(lyrics.synced).map((row) => ({ at: row.timeMs + (offset ?? 0) - LINE_LEAD_MS, text: row.rest ? "" : row.text }));
}

/** The song that may go on outside the app; none while YouTube's own player has it, which stops there. */
function playable() {
  const item = currentItem();
  if (!item || getMusicPlayerState().status === "idle") return null;
  return needsScreen() ? null : item;
}

const isPlaying = () => ["playing", "loading"].includes(getMusicPlayerState().status);

function now(): MusicNow | null {
  const item = playable();
  if (!item) return null;
  const cover = art && art.src === itemArtwork(item) ? art : null;
  const { shuffle, repeat } = getMusicPlayerState();
  return {
    id: itemId(item),
    title: itemTitle(item),
    artist: itemSubtitle(item),
    album: item.kind === "track" ? item.track.album ?? item.track.anime ?? "" : "",
    art: cover?.data ?? null,
    accent: cover?.accent ?? null,
    shuffle,
    repeat,
    island: readFloatingIslandPreference(),
    lines: item.kind === "track" ? sungLines(item.track.id) : [],
    playing: isPlaying(),
    live: isLive(item),
    hasNext: hasNext(),
    position: Math.round(currentTime() * 1000),
    duration: Math.round(getMusicPlayerState().duration * 1000),
  };
}

function run(action: string, position: number) {
  switch (action) {
    case "play": if (!isPlaying()) togglePlay(); break;
    case "pause": pauseMusic(); break;
    case "next": next(); break;
    case "previous": previous(); break;
    case "seek": seek(position / 1000); break;
    case "shuffle": toggleShuffle(); break;
    case "repeat": cycleRepeat(); break;
    case "open": setExpanded(true); break;
    case "stop": stopMusic(); break;
  }
}

async function readArt(src: string): Promise<{ data: string; accent: string }> {
  const url = await musicArtUrl(src);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = ART_SIZE;
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const context = canvas.getContext("2d")!;
    context.drawImage(
      image,
      (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side,
      0, 0, ART_SIZE, ART_SIZE,
    );
    const data = canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
    // The colour comes from the cover made small, as in the app.
    context.drawImage(canvas, 0, 0, ACCENT_SIZE, ACCENT_SIZE);
    return { data, accent: readAccent(context.getImageData(0, 0, ACCENT_SIZE, ACCENT_SIZE).data) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Starts telling Android about the music. Does nothing elsewhere. */
export function startAndroidMusic(): (() => void) | undefined {
  const bridge = window.Anime3rbAndroid;
  if (!bridge?.musicChanged) return;
  window.__anime3rbMusic = { state: now, run, wantsIsland: wantsFloatingIsland };
  let told = "";
  let clock = { position: 0, at: 0 };

  const update = () => {
    const item = playable();
    const { position, duration, shuffle, repeat } = getMusicPlayerState();
    const island = readFloatingIslandPreference();
    const src = item ? itemArtwork(item) ?? null : null;
    if (src && art?.src !== src) {
      const reading = { src, data: null as string | null, accent: null as string | null };
      art = reading;
      readArt(src).then((read) => {
        Object.assign(reading, read);
        if (art === reading) update();
      }, () => undefined);
    }
    // Only the island shows lyrics.
    if (island && item?.kind === "track" && words?.id !== item.track.id) {
      const reading = { id: item.track.id, lyrics: null as MusicLyrics | null };
      words = reading;
      songLyrics(item.track).then((lyrics) => {
        reading.lyrics = lyrics;
        if (words === reading) update();
      }, () => undefined);
    }
    const playing = isPlaying();
    const expected = clock.position + (playing ? (performance.now() - clock.at) / 1000 : 0);
    // The lines' times move with the song's timing, set in Now Playing.
    const offset = item?.kind === "track" ? lyricsOffset(item.track.id) ?? "" : "";
    const key = item ? [itemId(item), playing, Math.round(duration), hasNext(), Boolean(art?.data), shuffle, repeat, island, Boolean(words?.lyrics), offset].join("|") : "";
    if (key === told && (!item || Math.abs(position - expected) < JUMP_SECONDS)) return;
    told = key;
    clock = { position, at: performance.now() };
    bridge.musicChanged!();
  };

  const stop = subscribeMusicPlayer(update);
  // What comes next depends on whether the app is on the screen.
  document.addEventListener("visibilitychange", update);
  const stopPreference = onFloatingIslandChange(update);
  const stopOffsets = onLyricsOffsetChange(update);
  update();
  return () => {
    stop();
    stopPreference();
    stopOffsets();
    document.removeEventListener("visibilitychange", update);
    delete window.__anime3rbMusic;
  };
}
