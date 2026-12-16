import { useSyncExternalStore } from "react";
import { reportStorageWriteFailure } from "./storage-warning";

/**
 * Sleep mode: while it is on, watching at night gets quieter and darker, and
 * after a few episodes the app asks once, then closes.
 *
 * The settings belong to the device. The session (one night) is kept in memory
 * only, so it lives through episode, source and page changes.
 */
export type SleepSettings = { version: 1; enabled: boolean; startVolume: number; episodeLimit: number };

export const SLEEP_STORAGE_KEY = "a3:sleep-mode";
/** In percent, as they are stored. */
export const SLEEP_START_VOLUMES: readonly number[] = [20, 25, 30];
export const SLEEP_EPISODE_LIMITS: readonly number[] = [1, 2, 3, 4, 5];
export const DEFAULT_SLEEP_SETTINGS: Readonly<SleepSettings> = Object.freeze({
  version: 1, enabled: false, startVolume: 25, episodeLimit: 3,
});

/** Five points in ten minutes, spread out so that no step can be heard. */
const FADE_PER_MS = 0.05 / 600_000;
const FLOOR = 0.1;
/** How far the fade goes before the player hears about it. */
const FADE_STEP = 0.0025;
const TICK_MS = 1000;
/** A longer gap is a sleeping device or a hidden page, not playback. */
const MAX_TICK_MS = 2000;
export const WARNING_MS = 30_000;
export const SNOOZE_MS = 10 * 60_000;
/** Nothing played after the last episode, and nobody touched the app. */
export const IDLE_MS = 5 * 60_000;
/** After this long without playback the night is over. */
export const EXPIRY_MS = 60 * 60_000;
/** The screen stays dim across the short stop between two episodes. */
const DIM_GRACE_MS = 2000;

export type SleepWarning = { reason: "limit" | "idle"; secondsLeft: number };
export type SleepState = {
  settings: SleepSettings;
  active: boolean;
  /** Finished in this session, and how many are allowed. */
  episodes: number;
  limit: number;
  /** The most the volume may be now, 0 to 1. */
  cap: number;
  startCap: number;
  /** False after the user set the volume: it is theirs for the session. */
  fading: boolean;
  dim: boolean;
  warning: SleepWarning | null;
  /** Playback was stopped; the screen is black until it is touched or the app closes. */
  dark: boolean;
};

/** Plays the episode that the warning held back. */
type Held = { play: () => void; auto: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readSettings(): SleepSettings {
  try {
    const value: unknown = JSON.parse(globalThis.localStorage?.getItem(SLEEP_STORAGE_KEY) ?? "null");
    if (!isRecord(value) || value.version !== 1) return { ...DEFAULT_SLEEP_SETTINGS };
    return {
      version: 1,
      enabled: value.enabled === true,
      startVolume: SLEEP_START_VOLUMES.includes(value.startVolume as number)
        ? value.startVolume as number : DEFAULT_SLEEP_SETTINGS.startVolume,
      episodeLimit: SLEEP_EPISODE_LIMITS.includes(value.episodeLimit as number)
        ? value.episodeLimit as number : DEFAULT_SLEEP_SETTINGS.episodeLimit,
    };
  } catch {
    return { ...DEFAULT_SLEEP_SETTINGS };
  }
}

function idle(settings: SleepSettings): SleepState {
  const startCap = settings.startVolume / 100;
  return {
    settings, active: false, episodes: 0, limit: settings.episodeLimit, cap: startCap, startCap,
    fading: false, dim: false, warning: null, dark: false,
  };
}

let state = idle(readSettings());
let playing = false;
let buffering = false;
let playedMs = 0;
let lastTick = 0;
let lastPlayedAt = 0;
/** When an episode ended by itself with nothing after it. */
let endedAt: number | null = null;
let snoozeLeft = 0;
let warningLeft = 0;
let held: Held | null = null;
/** The user ended the session: no new one until the night is over. */
let dismissed = false;
let timer: ReturnType<typeof setInterval> | null = null;
const counted = new Set<string>();
const listeners = new Set<() => void>();
const stoppers = new Set<() => void>();

function emit(patch: Partial<SleepState>) {
  const keys = Object.keys(patch) as (keyof SleepState)[];
  if (keys.every((key) => Object.is(state[key], patch[key]))) return;
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

function syncTimer() {
  const needed = state.active || dismissed;
  if (needed && timer === null) {
    lastTick = Date.now();
    timer = setInterval(tick, TICK_MS);
  } else if (!needed && timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

function clearSession(patch: Partial<SleepState> = {}) {
  playedMs = 0;
  endedAt = null;
  snoozeLeft = 0;
  held = null;
  counted.clear();
  emit({ ...idle(state.settings), ...patch });
}

function startSession() {
  clearSession();
  lastPlayedAt = Date.now();
  emit({ active: true, fading: true, dim: true });
  syncTimer();
}

function warn(reason: SleepWarning["reason"]) {
  if (state.warning) return;
  warningLeft = WARNING_MS;
  emit({ warning: { reason, secondsLeft: Math.ceil(WARNING_MS / 1000) }, dim: true });
}

function tick() {
  const now = Date.now();
  const delta = Math.min(MAX_TICK_MS, Math.max(0, now - lastTick));
  lastTick = now;
  if (playing) lastPlayedAt = now;
  else if (now - lastPlayedAt >= EXPIRY_MS) {
    dismissed = false;
    if (state.active) clearSession();
    syncTimer();
    return;
  }
  if (!state.active) return;

  if (playing && !buffering) {
    playedMs += delta;
    const cap = Math.max(FLOOR, state.startCap - playedMs * FADE_PER_MS);
    if (state.cap - cap >= FADE_STEP || (cap === FLOOR && state.cap !== FLOOR)) emit({ cap });
  }
  if (!playing && endedAt === null && !state.warning && now - lastPlayedAt >= DIM_GRACE_MS) emit({ dim: false });

  // Nobody can answer a question on a screen that is off.
  if (document.hidden && !playing) return;

  if (state.warning) {
    warningLeft -= delta;
    if (warningLeft <= 0) turnOffForSleep();
    else {
      const secondsLeft = Math.ceil(warningLeft / 1000);
      if (secondsLeft !== state.warning.secondsLeft) emit({ warning: { ...state.warning, secondsLeft } });
    }
    return;
  }
  if (snoozeLeft > 0) {
    snoozeLeft -= delta;
    if (snoozeLeft <= 0) {
      snoozeLeft = 0;
      warn("limit");
    }
    return;
  }
  if (!playing && endedAt !== null && now - endedAt >= IDLE_MS) warn("idle");
}

export function getSleepState(): SleepState {
  return state;
}

export function subscribeSleep(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useSleep(): SleepState {
  return useSyncExternalStore(subscribeSleep, getSleepState, getSleepState);
}

export function setSleepSettings(patch: Partial<Omit<SleepSettings, "version">>) {
  const settings = { ...state.settings, ...patch };
  try {
    globalThis.localStorage?.setItem(SLEEP_STORAGE_KEY, JSON.stringify(settings));
  } catch (error) {
    reportStorageWriteFailure(error);
  }
  const turned = settings.enabled !== state.settings.enabled;
  emit({ settings });
  if (turned) {
    dismissed = false;
    if (!settings.enabled) clearSession();
    else if (playing) startSession();
    syncTimer();
    return;
  }
  if (!state.active) {
    clearSession();
    return;
  }
  // A choice made during the night holds for that night. It never ends it on
  // the spot: the next episode to finish is the first that can.
  if (patch.episodeLimit !== undefined) emit({ limit: Math.max(settings.episodeLimit, state.episodes + 1) });
  if (patch.startVolume !== undefined) {
    const startCap = settings.startVolume / 100;
    emit({ startCap, cap: Math.max(FLOOR, startCap - playedMs * FADE_PER_MS) });
  }
}

/** The player says what it is doing; a player that goes away reports false. */
export function reportSleepPlayback(nowPlaying: boolean, nowBuffering = false) {
  if (playing && !nowPlaying) lastPlayedAt = Date.now();
  playing = nowPlaying;
  buffering = nowBuffering;
  if (!playing) return;
  // Back after a night off: the timer may not have run while the app was away.
  if ((state.active || dismissed) && Date.now() - lastPlayedAt >= EXPIRY_MS) {
    dismissed = false;
    if (state.active) clearSession();
  }
  endedAt = null;
  lastPlayedAt = Date.now();
  if (state.settings.enabled && !state.active && !dismissed) startSession();
  else if (state.active) emit({ dim: true, dark: false });
}

/**
 * An episode was finished: it ended, or it was left after its completion point.
 * Returns true when the next one must wait for the answer to the warning.
 */
export function finishSleepEpisode(key: string, ended: boolean, next: Held | null = null): boolean {
  if (!state.active) return false;
  if (ended && !next?.auto) endedAt = Date.now();
  if (!counted.has(key)) {
    counted.add(key);
    emit({ episodes: state.episodes + 1 });
  }
  if (state.warning) {
    if (ended && next) held = next;
    return ended;
  }
  if (snoozeLeft > 0 || state.episodes < state.limit) return false;
  if (ended) held = next;
  warn("limit");
  return ended;
}

/** The volume the user chose, brought down to tonight's level. */
export function sleepVolume(volume: number, sleep: Pick<SleepState, "fading" | "cap" | "startCap">): number {
  if (!sleep.fading) return volume;
  // Someone who already listens below the start level gets the same fade.
  return Math.min(volume, sleep.startCap) * (sleep.cap / sleep.startCap);
}

/** The user set the volume: it stays where they put it. */
export function keepSleepVolume() {
  if (state.active) emit({ fading: false });
}

function answer() {
  const next = held;
  held = null;
  endedAt = null;
  emit({ warning: null });
  return next;
}

export function allowOneMoreEpisode() {
  if (!state.warning) return;
  const next = answer();
  emit({ limit: state.episodes + 1 });
  next?.play();
}

export function snoozeSleep() {
  if (!state.warning) return;
  const next = answer();
  snoozeLeft = SNOOZE_MS;
  if (next?.auto) next.play();
}

/** Nothing was playing, and someone answered. */
export function stayAwake() {
  if (!state.warning) return;
  answer();
  emit({ dim: playing });
}

/** Someone is awake: an app left on its last picture is not asleep after all. */
export function noteAwake() {
  if (endedAt === null || state.warning) return;
  endedAt = null;
  emit({ dim: playing });
}

export function endSleepSession() {
  if (!state.active) return;
  dismissed = true;
  clearSession();
  syncTimer();
}

/** Runs when Sleep mode stops playback: pause, save, leave full screen. */
export function onSleepStop(stop: () => void): () => void {
  stoppers.add(stop);
  return () => { stoppers.delete(stop); };
}

export function turnOffForSleep() {
  if (!state.active) return;
  // Stopped while it is still quiet, then the session gives the volume back.
  stoppers.forEach((stop) => stop());
  playing = false;
  clearSession({ dark: true });
  syncTimer();
}

export function wakeFromSleep() {
  emit({ dark: false });
}

export function resetSleepForTests() {
  if (timer !== null) clearInterval(timer);
  timer = null;
  playing = false;
  buffering = false;
  dismissed = false;
  clearSession();
  emit(idle(readSettings()));
}
