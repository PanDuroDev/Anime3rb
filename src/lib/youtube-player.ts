/*
 * YouTube songs play in YouTube's own embedded player, as YouTube's terms
 * ask: the video stays visible (at least 200×200) and nothing is pulled out
 * of it. The player is driven through the embed's documented postMessage
 * channel (the one YouTube's IFrame API script uses), so no outside script
 * runs in the app.
 *
 * One iframe for the whole app, kept in a fixed layer on <body>: moving an
 * iframe in the DOM reloads it, so it is placed over a "slot" instead (the
 * artwork in Now Playing), or floats in a corner card when there is none.
 */

export const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";

export type YouTubeEvents = {
  onReady: () => void;
  /** -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued. */
  onState: (state: number) => void;
  onTime: (seconds: number, duration: number) => void;
  onError: (code: number) => void;
};

let layer: HTMLDivElement | null = null;
let frame: HTMLIFrameElement | null = null;
let ready = false;
let videoId: string | null = null;
let listenTimer: number | undefined;
let events: YouTubeEvents | null = null;
let lastTime = 0;
let lastDuration = 0;
let slot: HTMLElement | null = null;
let follow = 0;
let placed = "";
const queued: [string, unknown[]][] = [];

const validId = (id: string) => /^[A-Za-z0-9_-]{11}$/.test(id);

function post(message: Record<string, unknown>) {
  frame?.contentWindow?.postMessage(JSON.stringify({ ...message, id: 1, channel: "widget" }), YOUTUBE_EMBED_ORIGIN);
}

function command(func: string, args: unknown[] = []) {
  if (!ready) {
    queued.push([func, args]);
    return;
  }
  post({ event: "command", func, args });
}

function onMessage(event: MessageEvent) {
  if (event.origin !== YOUTUBE_EMBED_ORIGIN || event.source !== frame?.contentWindow) return;
  let data: { event?: string; info?: unknown };
  try {
    data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
  } catch {
    return;
  }
  if (!data || typeof data !== "object") return;
  if (data.event === "onReady" || (data.event === "initialDelivery" && !ready)) {
    if (!ready) {
      ready = true;
      window.clearInterval(listenTimer);
      for (const [func, args] of queued.splice(0)) post({ event: "command", func, args });
      events?.onReady();
    }
    return;
  }
  if (data.event === "onStateChange" && typeof data.info === "number") {
    events?.onState(data.info);
    return;
  }
  if (data.event === "onError") {
    events?.onError(typeof data.info === "number" ? data.info : 0);
    return;
  }
  if (data.event === "infoDelivery" && data.info && typeof data.info === "object") {
    const info = data.info as Record<string, unknown>;
    if (typeof info.playerState === "number") events?.onState(info.playerState);
    if (typeof info.currentTime === "number") lastTime = info.currentTime;
    if (typeof info.duration === "number" && info.duration > 0) lastDuration = info.duration;
    if (typeof info.currentTime === "number") events?.onTime(lastTime, lastDuration);
  }
}

function ensureLayer(): HTMLDivElement {
  if (layer) return layer;
  layer = document.createElement("div");
  layer.className = "youtube-layer";
  layer.dataset.mode = "floating";
  layer.hidden = true;
  document.body.append(layer);
  window.addEventListener("message", onMessage);
  window.addEventListener("resize", place);
  return layer;
}

function embedUrl(id: string, volume: number, muted: boolean): string {
  const params = new URLSearchParams({
    enablejsapi: "1",
    autoplay: "1",
    playsinline: "1",
    rel: "0",
    iv_load_policy: "3",
    origin: window.location.origin,
    widget_referrer: window.location.origin,
  });
  if (muted) params.set("mute", "1");
  void volume;
  return `${YOUTUBE_EMBED_ORIGIN}/embed/${id}?${params}`;
}

/** Starts a video, reusing the player when it is already loaded. */
export function loadYouTube(id: string, handlers: YouTubeEvents, options: { volume: number; muted: boolean; start?: number }) {
  if (!validId(id)) {
    handlers.onError(2);
    return;
  }
  events = handlers;
  lastTime = options.start ?? 0;
  lastDuration = 0;
  const host = ensureLayer();
  host.hidden = false;
  place();
  if (frame && ready) {
    videoId = id;
    command("loadVideoById", [{ videoId: id, startSeconds: options.start ?? 0 }]);
    command("setVolume", [Math.round(options.volume * 100)]);
    command(options.muted ? "mute" : "unMute");
    return;
  }
  frame?.remove();
  ready = false;
  queued.length = 0;
  videoId = id;
  frame = document.createElement("iframe");
  frame.className = "youtube-frame";
  frame.title = "YouTube video player";
  frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
  frame.referrerPolicy = "strict-origin-when-cross-origin";
  frame.src = embedUrl(id, options.volume, options.muted);
  frame.addEventListener("load", () => {
    // Keep saying "listening" until the player answers, as the IFrame API does.
    window.clearInterval(listenTimer);
    post({ event: "listening" });
    listenTimer = window.setInterval(() => {
      if (ready) window.clearInterval(listenTimer);
      else post({ event: "listening" });
    }, 250);
  });
  host.append(frame);
  command("setVolume", [Math.round(options.volume * 100)]);
}

export const playYouTube = () => command("playVideo");
export const pauseYouTube = () => command("pauseVideo");
export function seekYouTube(seconds: number) {
  lastTime = seconds;
  command("seekTo", [seconds, true]);
}
export const setYouTubeVolume = (volume: number) => command("setVolume", [Math.round(volume * 100)]);
export const setYouTubeMuted = (muted: boolean) => command(muted ? "mute" : "unMute");
export const youTubeTime = () => lastTime;
export const youTubeVideo = () => videoId;

/** Removes the player, e.g. when a song from another source starts. */
export function closeYouTube() {
  window.clearInterval(listenTimer);
  frame?.remove();
  frame = null;
  ready = false;
  videoId = null;
  events = null;
  queued.length = 0;
  if (layer) layer.hidden = true;
}

/* Placement: over a slot when one is shown, otherwise a floating card. */

function place() {
  if (!layer) return;
  if (slot && slot.isConnected) {
    const box = slot.getBoundingClientRect();
    const key = `${box.left},${box.top},${box.width},${box.height}`;
    if (key === placed && layer.dataset.mode === "slot") return;
    placed = key;
    layer.dataset.mode = "slot";
    layer.style.left = `${box.left}px`;
    layer.style.top = `${box.top}px`;
    layer.style.width = `${box.width}px`;
    layer.style.height = `${box.height}px`;
  } else {
    placed = "";
    layer.dataset.mode = "floating";
    layer.style.removeProperty("left");
    layer.style.removeProperty("top");
    layer.style.removeProperty("width");
    layer.style.removeProperty("height");
  }
}

/** Puts the player over `element` until it is released (null). */
export function setYouTubeSlot(element: HTMLElement | null) {
  slot = element;
  cancelAnimationFrame(follow);
  place();
  // The slot moves with Now Playing's animations and layout changes, which
  // no observer reports: follow it every frame while it is shown.
  if (!element) return;
  const track = () => {
    place();
    if (slot === element) follow = requestAnimationFrame(track);
  };
  follow = requestAnimationFrame(track);
}

export function setYouTubeHidden(hidden: boolean) {
  if (layer && frame) layer.hidden = hidden;
}
