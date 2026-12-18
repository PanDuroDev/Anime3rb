import { useSyncExternalStore } from "react";
import {
  itemArtwork,
  itemId,
  itemSubtitle,
  itemTitle,
  musicStream,
  type PlayableItem,
} from "./music-api";
import { downloadedFile } from "./music-downloads";
import { localTrackFile, musicArtUrl, rememberPlayed } from "./music-library";
import {
  closeYouTube,
  loadYouTube,
  pauseYouTube,
  playYouTube,
  seekYouTube,
  setYouTubeMuted,
  setYouTubeVolume,
  youTubeReady,
} from "./youtube-player";
import { createFade } from "./fade";
import { onScreenPlayerClosed, screenPlayer } from "./screen-player";
import { openRing, type Ring } from "./sound-room";
import { prepareSound, soundAvailable, soundReady, youTubeSound } from "./youtube-provider";
import { errorText } from "./text.ts";

/*
 * One audio element for the whole app, outside React, so music keeps playing
 * while pages change. Components read it through `useMusicPlayer`.
 */

export type RepeatMode = "off" | "all" | "one";
export type PlayerStatus = "idle" | "loading" | "playing" | "paused" | "error";
export type PlayerPanel = "lyrics" | "queue" | null;

export type MusicPlayerState = {
  queue: PlayableItem[];
  index: number;
  status: PlayerStatus;
  error: string | null;
  /** Seconds; updated a few times a second. Lyrics read `currentTime()` instead. */
  position: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  /** The full-window Now Playing view. */
  expanded: boolean;
  panel: PlayerPanel;
  /** Songs play in a room, whose echo goes on after a pause. */
  studio: boolean;
};

const SETTINGS_KEY = "a3:music-player";
const PREVIOUS_RESTARTS_AFTER = 3;
const SKIP_AFTER_ERROR_MS = 1800;
const FADE_OUT_MS = 380;
const FADE_IN_MS = 220;
const SEEK_FADE_MS = 120;

type Settings = Pick<MusicPlayerState, "volume" | "muted" | "shuffle" | "repeat" | "panel" | "studio">;

function readSettings(): Settings {
  const fallback: Settings = { volume: 0.8, muted: false, shuffle: false, repeat: "off", panel: "lyrics", studio: true };
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<Settings>;
    return {
      volume: typeof saved.volume === "number" && saved.volume >= 0 && saved.volume <= 1 ? saved.volume : fallback.volume,
      muted: saved.muted === true,
      shuffle: saved.shuffle === true,
      repeat: saved.repeat === "all" || saved.repeat === "one" ? saved.repeat : "off",
      panel: saved.panel === "queue" || saved.panel === null ? saved.panel : "lyrics",
      studio: saved.studio !== false,
    };
  } catch {
    return fallback;
  }
}

let state: MusicPlayerState = {
  queue: [],
  index: -1,
  status: "idle",
  error: null,
  position: 0,
  duration: 0,
  expanded: false,
  ...readSettings(),
};
/** The queue in its original order, for turning shuffle off. */
let unshuffled: PlayableItem[] | null = null;
const listeners = new Set<() => void>();
let audio: HTMLAudioElement | null = null;
let objectUrl: string | null = null;
let loadToken = 0;
let retriedId: string | null = null;
let skipTimer: number | undefined;
/**
 * Songs that failed one after another since one last played. With Repeat all
 * the queue wraps, so a queue where nothing plays would be tried forever.
 */
let failedInRow = 0;
/**
 * Whether the listener wants sound. A pause that lands while a song is still
 * loading must hold: YouTube's player and a late stream would otherwise start
 * playing anyway, e.g. behind an episode.
 */
let wanted = false;

/** Moves the sound under the chosen volume, which stays as it is. */
const fade = createFade((level) => {
  if (audio) audio.volume = state.volume * level;
  // Whichever it is: the next song is already current while this one fades.
  if (youTubeReady()) setYouTubeVolume(state.volume * level);
});
let room: Ring | null = null;
const audible = () => (state.muted ? 0 : state.volume);

function enterRoom() {
  if (!room && state.studio && audio && !audio.paused) room = openRing(audio, audible());
}

function leaveRoom() {
  room?.close();
  room = null;
}

/** A song on its way out, until it is silent and paused. */
let leaving: { done: Promise<void>; resumable: boolean } | null = null;
/** The app pauses the element itself here: not news for the buttons. */
let ownPause = false;

/**
 * Takes the sound down, then pauses. With `ring` the room rings on after it.
 * Returns nothing when there was no sound.
 */
function hush({ ring, keepPlace }: { ring: boolean; keepPlace: boolean }): Promise<void> | null {
  if (leaving) {
    leaving.resumable &&= keepPlace;
    return leaving.done;
  }
  const youTube = isYouTube(currentItem());
  const media = audio;
  const sounding = youTube ? state.status === "playing" : Boolean(media?.src && !media.paused && !media.ended);
  if (!sounding) return null;
  const at = currentTime();
  const live = !youTube && !Number.isFinite(media!.duration);
  // Off a phone's screen Android may stop the page in the middle of a fade.
  const silent = state.muted || state.volume === 0 || awayOnPhone();
  if (ring) room?.swell();
  else room?.setLevel(0);
  const pause = () => {
    if (youTube) pauseYouTube();
    else {
      if (!media!.paused) {
        ownPause = true;
        media!.pause();
      }
      // Back to where it was heard last, not where the fade ended.
      if (keepPlace && !live) media!.currentTime = at;
    }
    leaveRoom();
  };
  if (silent) {
    pause();
    return null;
  }
  const mine = {
    resumable: keepPlace,
    done: fade.to(0, FADE_OUT_MS).then((reached) => {
      if (leaving === mine) leaving = null;
      if (reached) pause();
    }),
  };
  leaving = mine;
  return mine.done;
}

/** Brings the sound back, also from the middle of a fade-out. */
function swell(milliseconds = FADE_IN_MS) {
  if (leaving) {
    // The room is as it was before the pause.
    leaveRoom();
    enterRoom();
  }
  leaving = null;
  void fade.to(1, milliseconds);
}

function emit(changes: Partial<MusicPlayerState>) {
  state = { ...state, ...changes };
  if (changes.status === "playing") failedInRow = 0;
  // The Dynamic Island, the lock screen and Control Center show play or
  // pause from this.
  if ("status" in changes && typeof navigator !== "undefined" && "mediaSession" in navigator) {
    try {
      navigator.mediaSession.playbackState = state.status === "playing" || state.status === "loading"
        ? "playing"
        : state.status === "paused" ? "paused" : "none";
    } catch {
      // Older webviews have no playback state.
    }
  }
  if ("volume" in changes || "muted" in changes || "shuffle" in changes || "repeat" in changes || "panel" in changes || "studio" in changes) {
    try {
      const { volume, muted, shuffle, repeat, panel, studio } = state;
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ volume, muted, shuffle, repeat, panel, studio }));
    } catch {
      // Settings simply aren't remembered.
    }
  }
  for (const listener of listeners) listener();
}

export function getMusicPlayerState(): MusicPlayerState {
  return state;
}

export function subscribeMusicPlayer(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMusicPlayer(): MusicPlayerState {
  return useSyncExternalStore(subscribeMusicPlayer, getMusicPlayerState, getMusicPlayerState);
}

export const currentItem = (value = state): PlayableItem | null => value.queue[value.index] ?? null;

/** The YouTube song playing as a file instead of in YouTube's own player. */
let directId: string | null = null;
/** Where it takes over, until the file is loaded. */
let directStart = 0;

/** Whether YouTube's own player plays this. */
const isYouTube = (item: PlayableItem | null | undefined): boolean =>
  item?.kind === "track" && item.track.source === "youtube" && item.track.id !== directId;
/** Whether this song stops when the app leaves a phone's screen. */
export const needsScreen = () => isYouTube(currentItem());
const youTubeId = (item: PlayableItem) => (item.kind === "track" ? item.track.id.slice("youtube:".length) : "");

/* YouTube reports its time a few times a second; between reports the time
   is carried forward from the clock, so lyrics stay smooth. */
let youTubeClock = { time: 0, at: 0 };

/** The live playback position, for smooth lyrics and the scrubber. */
export function currentTime(): number {
  if (isYouTube(currentItem())) {
    const running = state.status === "playing" ? (performance.now() - youTubeClock.at) / 1000 : 0;
    const time = youTubeClock.time + Math.min(running, 2);
    return state.duration ? Math.min(time, state.duration) : time;
  }
  if (directId && !audio?.src) return directStart;
  return audio?.currentTime ?? state.position;
}

function element(): HTMLAudioElement {
  if (audio) return audio;
  audio = new Audio();
  audio.preload = "auto";
  audio.volume = state.volume * fade.level;
  audio.muted = state.muted;
  let lastTick = 0;
  audio.addEventListener("timeupdate", () => {
    const now = performance.now();
    if (now - lastTick < 250 || leaving) return;
    lastTick = now;
    emit({ position: audio!.currentTime });
    updatePositionState();
    void prepareSongs(audio!.currentTime);
  });
  audio.addEventListener("durationchange", () => {
    const value = audio!.duration;
    emit({ duration: Number.isFinite(value) ? value : 0 });
  });
  audio.addEventListener("playing", () => {
    if (leaving) return;
    enterRoom();
    emit({ status: "playing", error: null });
  });
  // A new song is a new sound to copy.
  audio.addEventListener("emptied", leaveRoom);
  audio.addEventListener("waiting", () => { if (state.status === "playing") emit({ status: "loading" }); });
  audio.addEventListener("pause", () => {
    leaveRoom();
    if (ownPause) {
      ownPause = false;
      return;
    }
    if (state.status !== "error" && state.status !== "idle" && !audio!.ended) emit({ status: "paused" });
  });
  audio.addEventListener("ended", onEnded);
  audio.addEventListener("error", () => void onError());
  return audio;
}

function releaseObjectUrl() {
  const old = objectUrl;
  // The song may still be fading out.
  if (old) window.setTimeout(() => URL.revokeObjectURL(old), 2 * FADE_OUT_MS);
  objectUrl = null;
}

/** Sites that don't let other pages read their sound. */
const refusesRing = new Set<string>();
const siteOf = (src: string) => {
  try {
    return new URL(src).host;
  } catch {
    return "";
  }
};

/**
 * The ring at a pause needs to read the song's sound. Asked of a site that
 * doesn't allow it, the song wouldn't play at all, so a second try goes
 * without, and the site isn't asked again.
 */
function allowRing(item: PlayableItem, src: string, second = false) {
  const asks = !second && item.kind === "track" && !refusesRing.has(siteOf(src));
  element().crossOrigin = asks ? "anonymous" : null;
}

async function sourceFor(item: PlayableItem): Promise<string> {
  if (item.kind === "station") return item.station.url;
  const file = item.track.source === "local" ? await localTrackFile(item.track.id)
    : await downloadedFile(item.track.id);
  if (file) {
    releaseObjectUrl();
    objectUrl = URL.createObjectURL(file);
    return objectUrl;
  }
  const stream = await musicStream(item.track);
  if (!stream.url.startsWith("https://")) throw new Error("This song has no secure stream.");
  return stream.url;
}

/** How long YouTube's player may take to start before something is wrong. */
const YOUTUBE_START_MS = 12_000;
let startTimer: number | undefined;

/** The app is off the screen of a phone, where YouTube's own player stops. */
const awayOnPhone = () => typeof document !== "undefined" && document.hidden && Boolean(window.Anime3rbAndroid);

/**
 * Plays a YouTube song as a file from yt-dlp: one prepared before its turn,
 * one YouTube's player refuses, or any while a phone's screen is elsewhere.
 * YouTube's player is closed first, so the two are never heard together.
 */
async function loadDirectly(item: PlayableItem & { kind: "track" }, token: number, reason: string, at = 0) {
  closeYouTube();
  if (navigator.onLine === false && !soundReady(item.track.id)) {
    fail(reason);
    return;
  }
  const media = element();
  media.pause();
  media.removeAttribute("src");
  directId = item.track.id;
  directStart = at;
  emit({ status: wanted ? "loading" : "paused", error: null });
  try {
    const song = await youTubeSound(item.track);
    if (token !== loadToken) return;
    releaseObjectUrl();
    objectUrl = URL.createObjectURL(song);
    media.src = objectUrl;
    media.currentTime = at;
    if (!wanted) {
      emit({ status: "paused" });
      return;
    }
    await media.play();
    rememberPlayed(item);
  } catch (error) {
    if (token !== loadToken) return;
    if (error instanceof DOMException && error.name === "NotAllowedError") emit({ status: "paused" });
    else fail(reason);
  }
}

/** Into a song before the next one is fetched, so skipping through doesn't fetch them all. */
const PREPARE_AFTER_S = 8;
let preparedFor = 0;
let movedFor = 0;

/**
 * Called as a song plays. Readies the next YouTube song, and moves this one
 * from YouTube's player to a file: on a phone so that it goes on when the app
 * leaves the screen, elsewhere so that it can play in the room.
 */
async function prepareSongs(position: number) {
  const token = loadToken;
  const item = currentItem();
  if (preparedFor === token || !item || state.status !== "playing") return;
  const embedded = isYouTube(item);
  if (position < PREPARE_AFTER_S && !(embedded && window.Anime3rbAndroid)) return;
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  if (embedded && (window.Anime3rbAndroid || (state.studio && !connection?.saveData)) && item.kind === "track" && soundAvailable() && movedFor !== token) {
    movedFor = token;
    const ready = await youTubeSound(item.track).then(() => true, () => false);
    if (token !== loadToken) return;
    if (ready && isYouTube(item)) void loadDirectly(item, token, "YouTube couldn't play this song.", currentTime());
  }
  const following = state.queue[followingIndex()];
  const waits = following?.kind === "track" && following.track.source === "youtube" && !prepareSound(following.track);
  if (!waits) preparedFor = token;
}

function loadFromYouTube(item: PlayableItem & { kind: "track" }, token: number, start = 0, retried = false) {
  let remembered = false;
  let lastTick = 0;
  let started = false;
  /** Replaces the player and tries the song once more from where it was. */
  const retry = () => {
    if (retried) return false;
    const at = youTubeClock.time;
    closeYouTube();
    emit({ status: "loading", error: null });
    loadFromYouTube(item, token, at, true);
    return true;
  };
  window.clearTimeout(startTimer);
  startTimer = window.setTimeout(() => {
    if (token !== loadToken || started || !wanted) return;
    // Loaded but not started: the system wants a press first.
    if (youTubeReady()) emit({ status: "paused" });
    else if (!retry()) void loadDirectly(item, token, "YouTube isn't answering. Check your connection.", youTubeClock.time);
  }, YOUTUBE_START_MS);
  youTubeClock = { time: start, at: performance.now() };
  loadYouTube(youTubeId(item), {
    onReady: () => undefined,
    onState: (code) => {
      if (token !== loadToken) return;
      if (code === 1 || code === 3) started = true;
      if (code === 1) {
        // It keeps saying that it plays until its fade is over.
        if (leaving) return;
        if (!wanted) {
          pauseYouTube();
          if (state.status !== "paused") emit({ status: "paused" });
          return;
        }
        if (state.status !== "playing") emit({ status: "playing", error: null });
        youTubeClock = { time: youTubeClock.time, at: performance.now() };
        if (!remembered) {
          remembered = true;
          rememberPlayed(item);
        }
      } else if (code === 2 && state.status !== "paused") {
        youTubeClock = { time: currentTime(), at: performance.now() };
        emit({ status: "paused" });
      } else if (code === 3 && state.status === "playing") {
        emit({ status: "loading" });
      } else if (code === 0 && state.status !== "idle") {
        onEnded();
      }
    },
    onTime: (seconds, duration) => {
      if (token !== loadToken || leaving) return;
      youTubeClock = { time: seconds, at: performance.now() };
      const now = performance.now();
      if (now - lastTick < 250) return;
      lastTick = now;
      emit({ position: seconds, ...(duration > 0 ? { duration } : {}) });
      updatePositionState();
      void prepareSongs(seconds);
    },
    onError: (code) => {
      if (token !== loadToken) return;
      started = true;
      // 5: the player itself tripped, which a new one usually gets past.
      if (code === 5 && retry()) return;
      // 101 and 150: the owner doesn't allow playback in other apps.
      if (code === 100) fail("This video was removed from YouTube.");
      else void loadDirectly(item, token, code === 101 || code === 150
        ? "The owner of this video doesn't allow it to play outside YouTube."
        : "YouTube couldn't play this song.", youTubeClock.time);
    },
  }, { volume: state.volume, muted: state.muted, start });
}

async function load(index: number, autoplay = true) {
  window.clearTimeout(skipTimer);
  window.clearTimeout(startTimer);
  const item = state.queue[index];
  if (!item) return;
  const token = ++loadToken;
  // Before anything changes: it is the old song that fades.
  const quiet = hush({ ring: true, keepPlace: false });
  directId = null;
  wanted = autoplay;
  if (autoplay) screenPlayer()?.pause();
  const media = element();
  if (!quiet) media.pause();
  emit({ index, status: "loading", error: null, position: 0, duration: item.kind === "track" ? item.track.durationSeconds ?? 0 : 0 });
  void updateMediaSession(item);
  if (quiet) {
    await quiet;
    if (token !== loadToken) return;
  }
  fade.set(1);
  if (item.kind === "track" && item.track.source === "youtube") {
    if (soundReady(item.track.id) || (awayOnPhone() && soundAvailable())) {
      void loadDirectly(item, token, "YouTube couldn't play this song.");
    } else loadFromYouTube(item, token);
    return;
  }
  closeYouTube();
  try {
    const src = await sourceFor(item);
    if (token !== loadToken) return;
    allowRing(item, src);
    media.src = src;
    media.currentTime = 0;
    if (wanted) {
      await media.play();
      rememberPlayed(item);
    } else {
      emit({ status: "paused" });
    }
  } catch (error) {
    if (token !== loadToken) return;
    // A blocked autoplay is not a broken song: wait for the play button.
    if (error instanceof DOMException && error.name === "NotAllowedError") {
      emit({ status: "paused" });
      return;
    }
    // The element reports this one itself, and onError may still save it.
    if (error instanceof DOMException && (error.name === "NotSupportedError" || error.name === "AbortError")) return;
    fail(errorText(error, "This song can't be played."));
  }
}

function fail(message: string) {
  // Offline, every song would fail in turn: stay on this one.
  const item = currentItem();
  const local = item?.kind === "track" && item.track.source === "local";
  if (navigator.onLine === false && !local) {
    emit({ status: "error", error: "You're offline. Press play when you're back." });
    return;
  }
  emit({ status: "error", error: message });
  failedInRow += 1;
  window.clearTimeout(skipTimer);
  // Like Apple Music, a song that can't play is skipped; but not a station
  // off the air, which the listener chose for itself; not after a pause,
  // which holds; and not past one full pass of songs that all failed.
  if (isLive(item) || !wanted || failedInRow >= state.queue.length) return;
  if (followingIndex() >= 0) skipTimer = window.setTimeout(skipFailed, SKIP_AFTER_ERROR_MS);
}

/** On to the next song after one that failed, keeping count of the failures. */
function skipFailed() {
  const following = followingIndex();
  if (wanted && following >= 0) void load(following);
}

async function onError() {
  const item = currentItem();
  // A file from yt-dlp is already whole; loadDirectly says what went wrong.
  if (!item || !audio?.src || itemId(item) === directId || isYouTube(item)) return;
  const token = loadToken;
  // Signed stream links expire; one fresh link is tried before giving up.
  if (item.kind === "track" && item.track.source !== "local" && retriedId !== item.track.id) {
    retriedId = item.track.id;
    const at = audio.currentTime;
    const asked = audio.crossOrigin !== null;
    try {
      const src = await sourceFor(item);
      if (token !== loadToken) return;
      allowRing(item, src, true);
      audio.src = src;
      audio.currentTime = at;
      if (wanted) {
        await audio.play();
        rememberPlayed(item);
      }
      if (asked && !at) refusesRing.add(siteOf(src));
      return;
    } catch {
      // Falls through to the error below.
    }
  }
  fail(item.kind === "station" ? "This station is off the air." : "This song can't be played.");
}

/**
 * YouTube's player stops when the app leaves the screen on a phone. Without
 * yt-dlp, songs that need it are passed over until the app is back.
 */
const passedOver = (item: PlayableItem) =>
  awayOnPhone() && isYouTube(item) && !soundAvailable() && !(item.kind === "track" && soundReady(item.track.id));

/** The place in the queue of the song after this one, or -1. */
function followingIndex(): number {
  const { queue, index, repeat } = state;
  for (let at = index + 1; at < queue.length; at += 1) if (!passedOver(queue[at])) return at;
  if (repeat === "all") for (let at = 0; at <= index; at += 1) if (!passedOver(queue[at])) return at;
  return -1;
}

/** Whether Next has somewhere to go: never from live radio. */
export const hasNext = () => !isLive(currentItem()) && followingIndex() >= 0;

/**
 * Live radio: one station plays until the listener picks another, so the
 * controls that move through a queue or change its order are off for it.
 * The island, the mini player and Now Playing all follow this.
 */
export const isLive = (item: PlayableItem | null | undefined): boolean => item?.kind === "station";

function onEnded() {
  // Paused in its last moment: the pause counts.
  if (!wanted) return;
  if (state.repeat === "one") {
    if (isYouTube(currentItem())) {
      seekYouTube(0);
      playYouTube();
      return;
    }
    audio!.currentTime = 0;
    void audio!.play();
    return;
  }
  const following = followingIndex();
  if (following >= 0) void load(following);
  else emit({ status: "paused", position: 0 });
}

function shuffled<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** Plays `items` from `start`; with shuffle on, the rest follows in random order. */
export function playQueue(items: PlayableItem[], start = 0) {
  if (!items.length) return;
  const first = Math.min(Math.max(start, 0), items.length - 1);
  retriedId = null;
  failedInRow = 0;
  if (state.shuffle) {
    unshuffled = items;
    const rest = items.filter((_, index) => index !== first);
    emit({ queue: [items[first], ...shuffled(rest)] });
    void load(0);
  } else {
    unshuffled = null;
    emit({ queue: items });
    void load(first);
  }
}

/** Turns shuffle on and plays the songs from a random one. */
export function playShuffled(items: PlayableItem[]) {
  if (!items.length) return;
  if (!state.shuffle) emit({ shuffle: true });
  playQueue(items, Math.floor(Math.random() * items.length));
}

export function playItem(item: PlayableItem) {
  playQueue([item]);
}

export function togglePlay() {
  const media = element();
  if (state.index < 0) return;
  if (state.status === "error") {
    failedInRow = 0;
    void load(state.index);
    return;
  }
  if (state.status === "playing") {
    pauseMusic();
    return;
  }
  if (state.status === "paused") screenPlayer()?.pause();
  if (leaving && !leaving.resumable) {
    // The last song is still fading; the press is about the next one.
    wanted = !wanted;
    emit({ status: wanted ? "loading" : "paused" });
    return;
  }
  if (leaving) {
    // Pressed again before it was silent.
    wanted = true;
    swell();
    emit({ status: "playing" });
    return;
  }
  if (isYouTube(currentItem())) {
    wanted = state.status !== "loading";
    // Stopped before the player had loaded: start over, with its time limit.
    if (wanted && !youTubeReady()) void load(state.index);
    else if (wanted) {
      swell();
      playYouTube();
    } else {
      pauseYouTube();
      emit({ status: "paused" });
    }
    return;
  }
  if (state.status === "loading") {
    // Still fetching the stream: this press cancels the start.
    wanted = !wanted;
    if (!wanted) emit({ status: "paused" });
    else if (media.src) void media.play().catch(() => emit({ status: "paused" }));
    return;
  }
  if (media.paused) {
    wanted = true;
    if (!media.src) void load(state.index);
    else {
      swell();
      void media.play().catch(() => emit({ status: "paused" }));
    }
  } else pauseMusic();
}

/** `ring: false` for a pause that makes way for other sound. */
export function pauseMusic({ ring = true } = {}) {
  wanted = false;
  // A song that failed just before must not start the next one after the pause.
  window.clearTimeout(skipTimer);
  const youTube = isYouTube(currentItem());
  const at = currentTime();
  const quiet = hush({ ring, keepPlace: true });
  if (!quiet) {
    if (youTube && state.status !== "idle") pauseYouTube();
    else if (audio && !audio.paused) audio.pause();
  } else if (youTube) youTubeClock = { time: at, at: performance.now() };
  if (isPlaying()) emit({ status: "paused", ...(quiet ? { position: at } : {}) });
}

/** Whether something is playing or about to. */
const isPlaying = () => state.status === "playing" || state.status === "loading";

export function next() {
  if (isLive(currentItem())) return;
  const following = followingIndex();
  failedInRow = 0;
  if (following >= 0) void load(following);
}

export function previous() {
  if (!state.queue.length || isLive(currentItem())) return;
  failedInRow = 0;
  let before = state.index - 1;
  while (before >= 0 && passedOver(state.queue[before])) before -= 1;
  if (currentTime() > PREVIOUS_RESTARTS_AFTER || before < 0) {
    seek(0);
    if (!isPlaying()) togglePlay();
    return;
  }
  void load(before);
}

export function jumpTo(index: number) {
  failedInRow = 0;
  if (index >= 0 && index < state.queue.length) void load(index);
}

export function seek(seconds: number) {
  if (!Number.isFinite(seconds)) return;
  if (!leaving && state.status === "playing") {
    // Cuts into the middle of a sound click without this.
    fade.set(0);
    void fade.to(1, SEEK_FADE_MS);
  }
  if (isYouTube(currentItem())) {
    const at = Math.max(0, state.duration ? Math.min(seconds, state.duration - 0.25) : seconds);
    seekYouTube(at);
    youTubeClock = { time: at, at: performance.now() };
    emit({ position: at });
    return;
  }
  const media = element();
  const limit = state.duration || media.duration || 0;
  media.currentTime = Math.max(0, limit ? Math.min(seconds, limit - 0.25) : seconds);
  emit({ position: media.currentTime });
}

export function setVolume(volume: number) {
  const value = Math.min(1, Math.max(0, volume));
  element().muted = value === 0;
  setYouTubeMuted(value === 0);
  // The last level that could be heard is kept, for unmuting.
  if (value === 0) {
    emit({ muted: true });
    room?.setLevel(0);
    return;
  }
  emit({ volume: value, muted: false });
  room?.setLevel(value);
  element().volume = value * fade.level;
  setYouTubeVolume(value * fade.level);
}

export function toggleMute() {
  const media = element();
  media.muted = !state.muted;
  setYouTubeMuted(media.muted);
  emit({ muted: media.muted });
  room?.setLevel(audible());
}

export const useStudioSound = () =>
  useSyncExternalStore(subscribeMusicPlayer, () => state.studio, () => state.studio);

export function setStudioSound(studio: boolean) {
  emit({ studio });
  if (studio) enterRoom();
  else leaveRoom();
}

export function toggleShuffle() {
  const current = currentItem();
  if (!state.shuffle) {
    unshuffled = state.queue;
    const upcoming = state.queue.filter((_, index) => index !== state.index);
    emit({ shuffle: true, queue: current ? [current, ...shuffled(upcoming)] : state.queue, index: current ? 0 : -1 });
  } else {
    const original = unshuffled ?? state.queue;
    unshuffled = null;
    const index = current ? original.findIndex((item) => itemId(item) === itemId(current)) : -1;
    emit({ shuffle: false, queue: original, index: index >= 0 ? index : state.index });
  }
}

export function cycleRepeat() {
  emit({ repeat: state.repeat === "off" ? "all" : state.repeat === "all" ? "one" : "off" });
}

export function playNext(item: PlayableItem) {
  if (state.index < 0) {
    playItem(item);
    return;
  }
  const queue = [...state.queue];
  queue.splice(state.index + 1, 0, item);
  unshuffled = unshuffled ? [...unshuffled, item] : null;
  emit({ queue });
}

export function addToQueue(item: PlayableItem) {
  if (state.index < 0) {
    playItem(item);
    return;
  }
  unshuffled = unshuffled ? [...unshuffled, item] : null;
  emit({ queue: [...state.queue, item] });
}

export function removeFromQueue(index: number) {
  if (index === state.index || index < 0 || index >= state.queue.length) return;
  const removed = state.queue[index];
  const queue = state.queue.filter((_, position) => position !== index);
  unshuffled = unshuffled?.filter((item) => item !== removed) ?? null;
  emit({ queue, index: index < state.index ? state.index - 1 : state.index });
}

/** Stops playback and clears the queue; the mini player disappears. */
export function stopMusic() {
  const token = ++loadToken;
  wanted = false;
  window.clearTimeout(skipTimer);
  const clear = () => {
    if (token !== loadToken) return;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    closeYouTube();
    releaseObjectUrl();
  };
  const quiet = hush({ ring: true, keepPlace: false });
  if (quiet) void quiet.then(clear);
  else clear();
  unshuffled = null;
  emit({ queue: [], index: -1, status: "idle", error: null, position: 0, duration: 0, expanded: false });
  if ("mediaSession" in navigator) navigator.mediaSession.metadata = null;
}

export function setExpanded(expanded: boolean) {
  emit({ expanded });
}

export function setPanel(panel: PlayerPanel) {
  emit({ panel });
}

/* System media controls: keyboard media keys, the lock screen, Control Center. */

let artworkUrl: string | null = null;

async function updateMediaSession(item: PlayableItem) {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  const session = navigator.mediaSession;
  const album = item.kind === "track" ? item.track.album ?? item.track.anime ?? "" : "Live radio";
  session.metadata = new MediaMetadata({ title: itemTitle(item), artist: itemSubtitle(item), album });
  const art = itemArtwork(item);
  if (!art) return;
  try {
    const url = await musicArtUrl(art);
    if (currentItem() !== item) {
      URL.revokeObjectURL(url);
      return;
    }
    if (artworkUrl) URL.revokeObjectURL(artworkUrl);
    artworkUrl = url;
    session.metadata = new MediaMetadata({
      title: itemTitle(item),
      artist: itemSubtitle(item),
      album,
      artwork: [{ src: url, sizes: "512x512" }],
    });
  } catch {
    // Metadata without artwork.
  }
}

function updatePositionState() {
  if (!("mediaSession" in navigator)) return;
  const youTube = isYouTube(currentItem());
  const duration = youTube ? state.duration : audio?.duration ?? 0;
  if (!Number.isFinite(duration) || duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration,
      position: Math.min(currentTime(), duration),
      playbackRate: youTube ? 1 : audio?.playbackRate || 1,
    });
  } catch {
    // Older webviews reject position updates.
  }
}

if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
  const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
    ["play", () => {
      const screen = screenPlayer();
      if (screen) screen.play();
      else if (!isPlaying()) togglePlay();
    }],
    ["pause", () => {
      const screen = screenPlayer();
      if (screen) screen.pause();
      else pauseMusic();
    }],
    ["nexttrack", () => {
      const screen = screenPlayer();
      if (screen) screen.next?.();
      else next();
    }],
    ["previoustrack", () => { if (!screenPlayer()) previous(); }],
    ["seekto", (details) => { if (details.seekTime != null && !screenPlayer()) seek(details.seekTime); }],
    ["seekbackward", (details) => {
      const screen = screenPlayer();
      if (screen) screen.seekBy?.(-(details.seekOffset ?? 10));
      else seek(Math.max(0, currentTime() - (details.seekOffset ?? 10)));
    }],
    ["seekforward", (details) => {
      const screen = screenPlayer();
      if (screen) screen.seekBy?.(details.seekOffset ?? 10);
      else seek(currentTime() + (details.seekOffset ?? 10));
    }],
  ];
  for (const [action, handler] of handlers) {
    try {
      navigator.mediaSession.setActionHandler(action, handler);
    } catch {
      // The action isn't supported here.
    }
  }
}

// The system's controls show the song again once the video is gone.
onScreenPlayerClosed(() => {
  const item = currentItem();
  if (item) void updateMediaSession(item);
  else if (typeof navigator !== "undefined" && "mediaSession" in navigator) navigator.mediaSession.metadata = null;
});

// While developing, a hot reload replaces this module: silence the old audio.
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    loadToken += 1;
    window.clearTimeout(skipTimer);
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    closeYouTube();
  });
}
