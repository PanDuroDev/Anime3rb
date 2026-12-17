import { YOUTUBE_EMBED_ORIGIN } from "./youtube-player.ts";

/*
 * A YouTube player that answers like a <video> element, so the app's own
 * controls, keys, gestures, saved place and Sleep mode work it as they work any
 * other episode. It speaks over the message channel YouTube's IFrame API uses.
 * What that channel cannot do (quality, subtitles, hiding YouTube's controls)
 * is asked of the script the app runs in the frame, src-tauri/src/youtube-frame.js.
 */

/** Names the frame for that script, which leaves every other frame alone. */
export const YOUTUBE_FRAME_NAME = "kurogane-youtube";

export type YouTubeQuality = { name: string; height: number };

const HEIGHTS: Record<string, number> = {
  highres: 4320, hd2880: 2880, hd2160: 2160, hd1440: 1440, hd1080: 1080, hd720: 720,
  large: 480, medium: 360, small: 240, tiny: 144,
};

const PLAYER = { ended: 0, playing: 1, paused: 2, buffering: 3 };
/** A report this near to where it was sent comes from after the jump. */
const SEEK_NEAR_S = 3;
const SEEK_LIMIT_MS = 4000;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const amount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** The quality picked last, which the next episode opens in. */
let pickedQuality = "auto";

/** A subtitle track of the player, shaped like a TextTrack. Its lines are YouTube's to draw. */
class YouTubeTextTrack extends EventTarget {
  readonly kind = "captions";
  readonly cues = null;
  readonly id: string;
  readonly language: string;
  readonly label: string;
  private shown: TextTrackMode = "disabled";
  private readonly changed: () => void;

  constructor(language: string, label: string, changed: () => void) {
    super();
    this.id = `youtube:${language}`;
    this.language = language;
    this.label = label;
    this.changed = changed;
  }

  get mode(): TextTrackMode { return this.shown; }
  set mode(mode: TextTrackMode) {
    if (mode === this.shown) return;
    this.shown = mode;
    this.changed();
  }
}

class YouTubeTextTracks extends EventTarget {
  [index: number]: YouTubeTextTrack;
  length = 0;

  fill(tracks: YouTubeTextTrack[]): void {
    for (let index = 0; index < this.length; index += 1) delete this[index];
    tracks.forEach((track, index) => { this[index] = track; });
    this.length = tracks.length;
    this.dispatchEvent(new Event("addtrack"));
  }
}

export class YouTubeMedia extends EventTarget {
  src = "";
  currentSrc = "";
  duration = NaN;
  readyState = 0;
  paused = true;
  ended = false;
  seeking = false;
  readonly error = null;
  readonly textTracks = new YouTubeTextTracks();
  /** YouTube shows an advertisement, with its own buttons. */
  ad = false;
  qualities: YouTubeQuality[] = [];

  private readonly video: string;
  private readonly frame: () => Window | null | undefined;
  private ready = false;
  private started = false;
  private prepared = false;
  private state: number | null = null;
  private position = 0;
  private bufferedEnd = 0;
  private rate = 1;
  private level = 1;
  private sent: number | null = null;
  private silent = false;
  private seekTimer: ReturnType<typeof setTimeout> | null = null;
  private captions = "";

  constructor(video: string, frame: () => Window | null | undefined) {
    super();
    this.video = video;
    this.frame = frame;
  }

  // --- what a <video> has ---

  get currentTime(): number { return this.position; }
  set currentTime(value: number) {
    if (!Number.isFinite(value)) return;
    this.position = Math.max(0, this.duration > 0 ? Math.min(value, this.duration) : value);
    this.ended = false;
    this.seeking = true;
    this.emit("seeking");
    if (this.seekTimer) clearTimeout(this.seekTimer);
    // Before it first plays the player stays where it is: it starts there.
    if (this.started) {
      this.command("seekTo", this.position, true);
      this.seekTimer = setTimeout(() => this.landed(), SEEK_LIMIT_MS);
    } else {
      queueMicrotask(() => this.landed());
    }
  }

  get buffered(): TimeRanges {
    const end = this.bufferedEnd;
    return { length: end > 0 ? 1 : 0, start: () => 0, end: () => end };
  }

  get playbackRate(): number { return this.rate; }
  set playbackRate(value: number) {
    this.rate = value;
    this.command("setPlaybackRate", value);
  }

  get volume(): number { return this.level; }
  set volume(value: number) {
    if (value === this.level) return;
    this.level = value;
    this.sendVolume();
    this.emit("volumechange");
  }

  get muted(): boolean { return this.silent; }
  set muted(value: boolean) {
    if (value === this.silent) return;
    this.silent = value;
    this.command(value ? "mute" : "unMute");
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
    this.paused = false;
    this.ended = false;
    this.emit("play");
    if (!this.started) {
      this.started = true;
      this.readyState = Math.min(this.readyState, 1);
      this.emit("waiting");
      if (this.position >= 1) this.command("loadVideoById", { videoId: this.video, startSeconds: this.position });
      else this.command("playVideo");
    } else {
      this.command("playVideo");
    }
    return Promise.resolve();
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.command("pauseVideo");
    this.emit("pause");
  }

  // --- what is YouTube's own ---

  get quality(): string { return pickedQuality; }
  set quality(name: string) {
    pickedQuality = name;
    this.ask({ quality: name });
  }

  /** Takes a message of the frame, already known to come from it. */
  receive(data: unknown): void {
    if (!isRecord(data)) return;
    if (data.kurogane === "youtube") {
      if (typeof data.ad === "boolean") this.setAd(data.ad);
      if (Array.isArray(data.captions)) this.setCaptions(data.captions);
      return;
    }
    if (data.event === "onStateChange" && typeof data.info === "number") this.changed(data.info);
    const info = isRecord(data.info) ? data.info : null;
    if (info && (data.event === "initialDelivery" || data.event === "infoDelivery")) this.report(info);
    if (!this.ready && (data.event === "onReady" || data.event === "initialDelivery")) {
      this.ready = true;
      this.command(this.silent ? "mute" : "unMute");
      this.sent = null;
      this.sendVolume();
      if (this.src) this.announce();
    }
  }

  /** The frame is gone. What it last said stays, to be saved. */
  close(): void {
    if (this.seekTimer) clearTimeout(this.seekTimer);
    this.seekTimer = null;
  }

  private emit(type: string): void { this.dispatchEvent(new Event(type)); }

  private post(message: unknown): void { this.frame()?.postMessage(message, YOUTUBE_EMBED_ORIGIN); }

  private command(func: string, ...args: unknown[]): void {
    if (this.ready) this.post(JSON.stringify({ event: "command", func, args, id: 1, channel: "widget" }));
  }

  private ask(message: Record<string, unknown>): void { this.post({ kurogane: "youtube", ...message }); }

  private sendVolume(): void {
    const wanted = Math.round(this.level * 100);
    if (wanted === this.sent || !this.ready) return;
    this.sent = wanted;
    this.command("setVolume", wanted);
  }

  /** Says the episode is there, as a <video> does once it has read the file's head. */
  private announce(): void {
    if (!this.src) return;
    this.currentSrc = this.src;
    this.readyState = Math.max(this.readyState, 1);
    this.emit("loadedmetadata");
    this.emit("durationchange");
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

  private changed(next: number): void {
    if (next === this.state) return;
    this.state = next;
    if (next === PLAYER.playing) {
      this.started = true;
      this.ended = false;
      this.readyState = 4;
      if (this.paused) {
        this.paused = false;
        this.emit("play");
      }
      this.emit("playing");
      if (!this.prepared) {
        this.prepared = true;
        this.command("setPlaybackRate", this.rate);
        this.ask({ quality: pickedQuality });
      }
    } else if (next === PLAYER.paused) {
      this.readyState = 4;
      this.emit("canplay");
      if (!this.paused) {
        this.paused = true;
        this.emit("pause");
      }
    } else if (next === PLAYER.buffering) {
      if (this.ad) return;
      this.readyState = 1;
      if (!this.paused) this.emit("waiting");
    } else if (next === PLAYER.ended && this.started && !this.ad) {
      if (this.duration > 0) this.position = this.duration;
      this.readyState = 4;
      this.ended = true;
      this.emit("timeupdate");
      if (!this.paused) {
        this.paused = true;
        this.emit("pause");
      }
      this.emit("ended");
    }
  }

  private report(info: Record<string, unknown>): void {
    if (Array.isArray(info.availableQualityLevels)) this.setQualities(info.availableQualityLevels);
    // An advertisement's length and place are not the episode's.
    if (!this.ad) {
      if (amount(info.duration) && info.duration > 0 && info.duration !== this.duration) {
        this.duration = info.duration;
        this.emit("durationchange");
      }
      if (amount(info.videoLoadedFraction) && this.duration > 0) {
        const end = Math.min(1, info.videoLoadedFraction) * this.duration;
        if (end !== this.bufferedEnd) {
          this.bufferedEnd = end;
          this.emit("progress");
        }
      }
      if (amount(info.currentTime) && this.started && !this.ended) this.moved(info.currentTime);
    }
    if (typeof info.playerState === "number") this.changed(info.playerState);
  }

  private moved(time: number): void {
    if (this.seeking) {
      if (Math.abs(time - this.position) > SEEK_NEAR_S) return;
      this.position = time;
      this.landed();
      return;
    }
    // The new player of a resumed episode says 0 until it has found its place.
    if (time === 0 && this.state !== PLAYER.playing && this.state !== PLAYER.paused) return;
    if (time === this.position) return;
    this.position = time;
    this.emit("timeupdate");
  }

  private setQualities(names: unknown[]): void {
    const qualities = names.flatMap((name) => (
      typeof name === "string" && name in HEIGHTS ? [{ name, height: HEIGHTS[name]! }] : []
    ));
    if (qualities.map(({ name }) => name).join() === this.qualities.map(({ name }) => name).join()) return;
    this.qualities = qualities;
    this.emit("qualitychange");
  }

  private setCaptions(list: unknown[]): void {
    const seen = new Set<string>();
    const tracks = list.flatMap((item) => {
      if (!isRecord(item) || typeof item.language !== "string" || seen.has(item.language)) return [];
      seen.add(item.language);
      const label = typeof item.label === "string" ? item.label : item.language;
      return [new YouTubeTextTrack(item.language, label, () => this.sendCaptions())];
    });
    this.captions = "unset";
    this.textTracks.fill(tracks);
    this.sendCaptions();
  }

  private sendCaptions(): void {
    const shown = Array.from(this.textTracks as ArrayLike<YouTubeTextTrack>).find((track) => track.mode === "showing");
    const language = shown?.language ?? "";
    if (language === this.captions) return;
    this.captions = language;
    this.ask({ caption: language });
  }
}
