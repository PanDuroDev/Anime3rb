import { itemArtwork, itemId, itemSubtitle, itemTitle } from "./music-api";
import { musicArtUrl } from "./music-library";
import {
  currentItem,
  currentTime,
  getMusicPlayerState,
  hasNext,
  next,
  pauseMusic,
  previous,
  seek,
  stopMusic,
  subscribeMusicPlayer,
  togglePlay,
} from "./music-player";

/*
 * Music that plays on when the app leaves the screen on Android, with the
 * system's own controls (src-tauri/android/MusicService.kt). Android's WebView
 * has no media session, so the app is told that something changed and reads
 * the song from here.
 */

/** The cover's size in the notification, in pixels. */
const ART_SIZE = 320;
/** Further than this from where the clock should be, the song was moved. */
const JUMP_SECONDS = 1.5;

type MusicNow = {
  title: string;
  artist: string;
  album: string;
  /** A JPEG in base64. */
  art: string | null;
  playing: boolean;
  live: boolean;
  hasNext: boolean;
  /** Milliseconds. */
  position: number;
  duration: number;
};

declare global {
  interface Window {
    __anime3rbMusic?: { state: () => MusicNow | null; run: (action: string, position: number) => void };
  }
}

let art: { src: string; data: string | null } | null = null;

/** The song that may go on outside the app; none for YouTube's, which plays only on screen. */
function playable() {
  const item = currentItem();
  if (!item || getMusicPlayerState().status === "idle") return null;
  return item.kind === "track" && item.track.source === "youtube" ? null : item;
}

const isPlaying = () => ["playing", "loading"].includes(getMusicPlayerState().status);

function now(): MusicNow | null {
  const item = playable();
  if (!item) return null;
  return {
    title: itemTitle(item),
    artist: itemSubtitle(item),
    album: item.kind === "track" ? item.track.album ?? item.track.anime ?? "" : "",
    art: art && art.src === itemArtwork(item) ? art.data : null,
    playing: isPlaying(),
    live: item.kind === "station",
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
    case "stop": stopMusic(); break;
  }
}

async function readArt(src: string): Promise<string> {
  const url = await musicArtUrl(src);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = ART_SIZE;
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    canvas.getContext("2d")!.drawImage(
      image,
      (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side,
      0, 0, ART_SIZE, ART_SIZE,
    );
    return canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Starts telling Android about the music. Does nothing elsewhere. */
export function startAndroidMusic(): (() => void) | undefined {
  const bridge = window.Anime3rbAndroid;
  if (!bridge?.musicChanged) return;
  window.__anime3rbMusic = { state: now, run };
  let told = "";
  let clock = { position: 0, at: 0 };

  const update = () => {
    const item = playable();
    const { position, duration } = getMusicPlayerState();
    const src = item ? itemArtwork(item) ?? null : null;
    if (src && art?.src !== src) {
      const reading = { src, data: null as string | null };
      art = reading;
      readArt(src).then((data) => {
        reading.data = data;
        if (art === reading) update();
      }, () => undefined);
    }
    const playing = isPlaying();
    const expected = clock.position + (playing ? (performance.now() - clock.at) / 1000 : 0);
    const key = item ? [itemId(item), playing, Math.round(duration), hasNext(), Boolean(art?.data)].join("|") : "";
    if (key === told && (!item || Math.abs(position - expected) < JUMP_SECONDS)) return;
    told = key;
    clock = { position, at: performance.now() };
    bridge.musicChanged!();
  };

  const stop = subscribeMusicPlayer(update);
  // What comes next depends on whether the app is on the screen.
  document.addEventListener("visibilitychange", update);
  update();
  return () => {
    stop();
    document.removeEventListener("visibilitychange", update);
    delete window.__anime3rbMusic;
  };
}
