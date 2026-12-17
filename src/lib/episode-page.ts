import { Channel, invoke } from "@tauri-apps/api/core";
import script from "../../src-tauri/src/episode-page.js?raw";
import { isRecord } from "./values.ts";

/* Dailymotion shows an episode only on its own page, and not in a frame, so the
   page opens in a window (src-tauri/src/episode_page.rs), or over the app on
   phones (EpisodePage.kt). This tells it what the app wants and hears where the
   episode is. One episode is open at a time. */

export type EpisodePageWish = {
  title: string;
  /** The app's buttons instead of Dailymotion's. */
  controls: boolean;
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
  /** "player" or "page" when Dailymotion's page isn't as expected, "video" when it won't play. */
  error: string;
  closed: boolean;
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
  return {
    ready: value.ready === true,
    time: Math.min(seconds(value.time), duration),
    duration,
    playing: value.playing === true,
    ad: value.ad === true,
    ended: value.ended === true,
    next: value.next === true,
    volumeSet: value.volumeSet === true,
    error: typeof value.error === "string" ? value.error.slice(0, 20) : "",
    closed: value.closed === true,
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
): { update: (wish: EpisodePageWish) => void; close: (afterEnd?: boolean) => void } {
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
    invoke("episode_page_open", { url, start, wish, onState: channel }).catch((error: unknown) => {
      if (current === open) onError(error);
    });
  }
  return {
    update(next) {
      open.wish = next;
      if (current === open && !android) void invoke("episode_page_wish", { wish: next }).catch(() => {});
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
