import type { EpisodePageCommand, EpisodePageState } from "./episode-page.ts";

/*
 * Dailymotion's player, on its page under the app's (lib/episode-page.ts),
 * answering like a <video> element. The app's own controls, keys, gestures,
 * saved place and Sleep mode then work it as they work any other episode. The
 * page says where it is a few times a second; this fills in between.
 */

export type SiteQuality = { name: string; height: number };

/** A report this near to where a seek was sent comes from after it. */
const SEEK_NEAR_S = 3;
const SEEK_LIMIT_MS = 4000;
/** The page answers a moment late: what it says meanwhile is from before. */
const COMMAND_SETTLE_MS = 1500;

/** The quality picked last, which the next episode opens in. */
let pickedQuality = "auto";

class NoTextTracks extends EventTarget {
  readonly length = 0;
}

export class DailymotionMedia extends EventTarget {
  src = "";
  currentSrc = "";
  duration = NaN;
  readyState = 0;
  paused = true;
  ended = false;
  seeking = false;
  readonly error = null;
  readonly textTracks = new NoTextTracks();
  /** Dailymotion shows an advertisement, with its own buttons. */
  ad = false;
  qualities: SiteQuality[] = [];

  private readonly send: (command: EpisodePageCommand) => void;
  private ready = false;
  private wantsPlay = false;
  private position = 0;
  private rate = 1;
  private level = 1;
  private silent = false;
  private waiting = false;
  private seekTarget = 0;
  private seekTimer: ReturnType<typeof setTimeout> | null = null;
  private playedAt = 0;
  private volumeAt = 0;

  constructor(send: (command: EpisodePageCommand) => void) {
    super();
    this.send = send;
  }

  // --- what a <video> has ---

  get currentTime(): number { return this.position; }
  set currentTime(value: number) {
    if (!Number.isFinite(value)) return;
    this.position = Math.max(0, this.duration > 0 ? Math.min(value, this.duration) : value);
    this.ended = false;
    this.seeking = true;
    this.seekTarget = this.position;
    this.emit("seeking");
    if (this.seekTimer) clearTimeout(this.seekTimer);
    if (this.ready) {
      this.send({ seek: this.position });
      this.seekTimer = setTimeout(() => this.landed(), SEEK_LIMIT_MS);
    } else {
      // The page opens where the episode was left.
      queueMicrotask(() => this.landed());
    }
  }

  get buffered(): TimeRanges {
    return { length: 0, start: () => 0, end: () => 0 };
  }

  get playbackRate(): number { return this.rate; }
  set playbackRate(value: number) {
    if (!Number.isFinite(value) || value <= 0) return;
    this.rate = value;
    if (this.ready) this.send({ speed: value });
    this.emit("ratechange");
  }

  get volume(): number { return this.level; }
  set volume(value: number) {
    if (!Number.isFinite(value) || value === this.level) return;
    this.level = Math.min(1, Math.max(0, value));
    this.volumeAt = Date.now();
    if (this.ready) this.send({ volume: this.level });
    this.emit("volumechange");
  }

  get muted(): boolean { return this.silent; }
  set muted(value: boolean) {
    if (value === this.silent) return;
    this.silent = value;
    this.volumeAt = Date.now();
    if (this.ready) this.send({ muted: value });
    this.emit("volumechange");
  }

  load(): void {
    if (this.ready && this.src) queueMicrotask(() => this.announce());
  }

  removeAttribute(name: string): void {
    if (name !== "src") return;
    this.src = "";
    this.currentSrc = "";
  }

  play(): Promise<void> {
    if (!this.paused) return Promise.resolve();
    // Dailymotion has gone on to a video of its own: the episode's page opens again.
    if (this.ended) {
      this.ended = false;
      this.ready = false;
      this.wantsPlay = true;
      this.position = 0;
      this.paused = false;
      this.emit("play");
      this.emit("replay");
      return Promise.resolve();
    }
    this.paused = false;
    this.ended = false;
    this.playedAt = Date.now();
    this.emit("play");
    if (this.ready) this.send({ play: true });
    else this.wantsPlay = true;
    return Promise.resolve();
  }

  pause(): void {
    this.wantsPlay = false;
    if (this.paused) return;
    this.paused = true;
    this.playedAt = Date.now();
    if (this.ready) this.send({ play: false });
    this.emit("pause");
  }

  // --- what is Dailymotion's own ---

  get quality(): string { return pickedQuality; }
  set quality(name: string) {
    pickedQuality = name;
    this.send({ quality: name === "auto" ? "default" : name });
  }

  /** What the page last said, already checked (readPageState). */
  receive(state: EpisodePageState): void {
    this.setAd(state.ad);
    if (!state.ready) return;
    if (!this.ready) this.begin(state);
    if (this.ad) return;
    this.setQualities(state.qualities);
    if (state.duration > 0 && state.duration !== this.duration) {
      this.duration = state.duration;
      this.emit("durationchange");
    }
    this.heardVolume(state);
    if (state.ended) {
      this.finish();
      return;
    }
    if (this.ended && state.time < this.duration - 1) this.ended = false;
    this.moved(state.time);
    this.heardPlaying(state);
  }

  /** The page is gone. What it last said stays, to be saved. */
  close(): void {
    if (this.seekTimer) clearTimeout(this.seekTimer);
    this.seekTimer = null;
  }

  private emit(type: string): void { this.dispatchEvent(new Event(type)); }

  private begin(state: EpisodePageState): void {
    this.ready = true;
    if (state.duration > 0) this.duration = state.duration;
    this.send({ volume: this.level, muted: this.silent });
    if (this.rate !== 1) this.send({ speed: this.rate });
    if (pickedQuality !== "auto") this.send({ quality: pickedQuality });
    this.announce();
    if (this.wantsPlay && !state.playing) this.send({ play: true });
    this.wantsPlay = false;
  }

  /** Says the episode is there, as a <video> does once it has read the file's head. */
  private announce(): void {
    if (!this.src || !this.ready) return;
    this.currentSrc = this.src;
    this.readyState = Math.max(this.readyState, 1);
    this.emit("loadedmetadata");
    this.emit("durationchange");
    this.readyState = 4;
    this.emit("canplay");
  }

  private landed(): void {
    if (!this.seeking) return;
    if (this.seekTimer) clearTimeout(this.seekTimer);
    this.seekTimer = null;
    this.seeking = false;
    this.emit("seeked");
    this.emit("timeupdate");
  }

  private setAd(ad: boolean): void {
    if (ad === this.ad) return;
    this.ad = ad;
    this.emit("adchange");
    // Not a stall: nothing of the episode loads meanwhile.
    if (ad) this.emit("canplay");
  }

  private moved(time: number): void {
    if (this.seeking) {
      if (Math.abs(time - this.seekTarget) > SEEK_NEAR_S) return;
      this.position = time;
      this.landed();
      return;
    }
    if (time === this.position) return;
    this.position = time;
    this.emit("timeupdate");
  }

  private heardPlaying(state: EpisodePageState): void {
    // Just after the app's own press, the page still says what was before it.
    if (Date.now() - this.playedAt < COMMAND_SETTLE_MS) return;
    if (state.playing && state.buffering !== this.waiting) {
      this.waiting = state.buffering;
      this.readyState = state.buffering ? 1 : 4;
      this.emit(state.buffering ? "waiting" : "playing");
    }
    if (state.playing && this.paused) {
      this.paused = false;
      this.readyState = 4;
      this.emit("play");
      this.emit("playing");
    } else if (!state.playing && !this.paused) {
      this.paused = true;
      this.waiting = false;
      this.emit("pause");
    }
  }

  /** The volume moved in Dailymotion's own buttons. */
  private heardVolume(state: EpisodePageState): void {
    if (Date.now() - this.volumeAt < COMMAND_SETTLE_MS) return;
    const level = Math.abs(state.volume - this.level) > 0.02;
    if (!level && state.muted === this.silent) return;
    this.level = state.volume;
    this.silent = state.muted;
    this.emit("volumechange");
  }

  private finish(): void {
    if (this.ended) return;
    if (this.duration > 0) this.position = this.duration;
    this.ended = true;
    this.emit("timeupdate");
    if (!this.paused) {
      this.paused = true;
      this.emit("pause");
    }
    this.emit("ended");
  }

  private setQualities(names: string[]): void {
    const qualities = names
      .map((name) => ({ name, height: Number(name) }))
      .sort((left, right) => right.height - left.height);
    if (qualities.map(({ name }) => name).join() === this.qualities.map(({ name }) => name).join()) return;
    this.qualities = qualities;
    this.emit("qualitychange");
  }
}
