import { Channel, invoke } from "@tauri-apps/api/core";
import script from "../../src-tauri/src/episode-page.js?raw";
import { isRecord } from "./values.ts";

/* Dailymotion shows an episode only on its own page, and not in a frame. On
   Windows the page lies inside the app's window, under the player
   (src-tauri/src/episode_page.rs); elsewhere it opens in a window of its own,
   or over the app on phones (EpisodePage.kt). This tells it what the app wants
   and hears where the episode is. One episode is open at a time. */

/** Windows lets the page lie under the app's see-through page. */
export const PAGE_INSIDE = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent || "") &&
  !/Android|iPhone|iPad/i.test(navigator.userAgent || "");

export type EpisodePageWish = {
  title: string;
  /** The app's buttons instead of Dailymotion's. */
  controls: boolean;
  /** The page draws the app's buttons itself. */
  bar?: boolean;
  /** The page lies inside the app's window. */
  inside?: boolean;
  /** Whether there is a next episode. */
  next: boolean;
  /** Sleep mode's highest volume, 0 to 1. */
  fade: number | null;
};

export type EpisodePageState = {
  ready: boolean;
  time: number;
  duration: number;
  playing: boolean;
  ad: boolean;
  ended: boolean;
  /** The person asked for the next episode. */
  next: boolean;
  volumeSet: boolean;
  /** The page itself is in full screen (Dailymotion's own button). */
  fullscreen: boolean;
  /** "player" or "page" when Dailymotion's page isn't as expected, "video" when it won't play. */
  error: string;
  closed: boolean;
  volume: number;
  muted: boolean;
  speed: number;
  quality: string;
  qualities: string[];
  buffering: boolean;
  /** Dailymotion shows a notice (about its cookies), and where, in parts of the page. */
  notice: [number, number, number, number] | null;
  /** The pointer is on that notice. */
  hover: boolean;
};

/** Where the page lies in the app's window, in its pixels. */
export type EpisodePagePlace = { x: number; y: number; width: number; height: number; over: boolean; shown: boolean };

export type EpisodePageCommand = {
  play?: boolean;
  seek?: number;
  volume?: number;
  muted?: boolean;
  speed?: number;
  quality?: string;
  fullscreen?: boolean;
};

type Open = { url: string; wish: EpisodePageWish; hear: (state: EpisodePageState) => void };

declare global {
  interface Window {
    /** What EpisodePage.kt reads. */
    __kuroganeEpisodePage?: { script: string; turn: (state: unknown) => unknown };
  }
}

/** Long enough for the next episode to take the window over. */
const CLOSE_AFTER_MS = 1_500;
const CLOSE_AFTER_END_MS = 8_000;

let current: Open | null = null;
let closing = 0;

/** Another site's word: only what it should be, and nothing else. */
export function readPageState(value: unknown): EpisodePageState | null {
  if (!isRecord(value)) return null;
  const seconds = (item: unknown) => (typeof item === "number" && Number.isFinite(item) && item > 0 ? item : 0);
  const duration = seconds(value.duration);
  const part = (item: unknown) => typeof item === "number" && Number.isFinite(item) ? Math.min(1, Math.max(0, item)) : 0;
  const box = Array.isArray(value.noticeBox) && value.noticeBox.length === 4 && value.notice === true
    ? value.noticeBox.map(part) as [number, number, number, number]
    : null;
  return {
    ready: value.ready === true,
    time: Math.min(seconds(value.time), duration),
    duration,
    playing: value.playing === true,
    ad: value.ad === true,
    ended: value.ended === true,
    next: value.next === true,
    volumeSet: value.volumeSet === true,
    fullscreen: value.fullscreen === true,
    error: typeof value.error === "string" ? value.error.slice(0, 20) : "",
    closed: value.closed === true,
    volume: typeof value.volume === "number" && value.volume >= 0 && value.volume <= 1 ? value.volume : 1,
    muted: value.muted === true,
    speed: typeof value.speed === "number" && value.speed > 0 && value.speed <= 4 ? value.speed : 1,
    quality: typeof value.quality === "string" && /^(default|\d{2,4})$/.test(value.quality) ? value.quality : "default",
    qualities: Array.isArray(value.qualities)
      ? value.qualities.filter((item): item is string => typeof item === "string" && /^\d{2,4}$/.test(item)).slice(0, 12)
      : [],
    buffering: value.buffering === true,
    notice: box,
    hover: Boolean(box) && value.hover === true,
  };
}

function hear(open: Open, value: unknown) {
  const state = readPageState(value);
  if (!state || current !== open) return;
  if (state.closed) {
    window.clearTimeout(closing);
    current = null;
    delete window.__kuroganeEpisodePage;
  }
  open.hear(state);
}

function androidPage(url: string, start: number) {
  const address = start >= 1 ? `${url}?start=${Math.floor(Math.min(start, 86_400))}` : url;
  const video = url.slice(url.lastIndexOf("/") + 1);
  // Opened over the last episode, the page may still answer for that one.
  let fresh = false;
  window.__kuroganeEpisodePage = {
    script,
    turn(state) {
      const open = current;
      if (!open) return null;
      if (fresh || (isRecord(state) && state.closed === true)) hear(open, state);
      fresh = true;
      return current ? { url: address, wish: { ...open.wish, video } } : null;
    },
  };
}

/**
 * Opens an episode's page, in the window that is there already if one is.
 * `url` is `https://www.dailymotion.com/video/<id>`. The answer changes the
 * wish, and closes the window unless another episode opens right after.
 */
export function openEpisodePage(
  url: string,
  start: number,
  wish: EpisodePageWish,
  onState: (state: EpisodePageState) => void,
  onError: (error: unknown) => void,
  /** Inside the app's window, here (Windows). */
  place?: EpisodePagePlace,
): {
  update: (wish: EpisodePageWish) => void;
  place: (place: EpisodePagePlace) => void;
  run: (command: EpisodePageCommand) => void;
  close: (afterEnd?: boolean) => void;
} {
  window.clearTimeout(closing);
  const open: Open = { url, wish, hear: onState };
  current = open;
  const android = window.Anime3rbAndroid;
  if (android) {
    androidPage(url, start);
    if (android.openEpisodePage) android.openEpisodePage();
    else onError(new Error("This version can't open the episode's page."));
  } else {
    const channel = new Channel<unknown>();
    channel.onmessage = (state) => hear(open, state);
    invoke("episode_page_open", { url, start, wish, place: place ?? null, onState: channel }).catch((error: unknown) => {
      if (current === open) onError(error);
    });
  }
  return {
    update(next) {
      open.wish = next;
      if (current === open && !android) void invoke("episode_page_wish", { wish: next }).catch(() => {});
    },
    place(where) {
      if (current === open && !android) void invoke("episode_page_place", { place: where }).catch(() => {});
    },
    run(command) {
      if (current === open && !android) void invoke("episode_page_run", { command }).catch(() => {});
    },
    close(afterEnd = false) {
      if (current !== open) return;
      open.hear = () => {};
      closing = window.setTimeout(() => {
        if (current !== open) return;
        current = null;
        // Android closes it at its next turn, which finds no episode.
        if (!android) void invoke("episode_page_close").catch(() => {});
      }, afterEnd ? CLOSE_AFTER_END_MS : CLOSE_AFTER_MS);
    },
  };
}
