import { describe, expect, it, vi } from "vitest";
import { YouTubeMedia } from "./youtube-media";

const SRC = "https://www.youtube-nocookie.com/embed/cZeO_M8GL9A";

function start() {
  const postMessage = vi.fn();
  const media = new YouTubeMedia("cZeO_M8GL9A", () => ({ postMessage }) as unknown as Window);
  const seen: string[] = [];
  for (const type of ["loadedmetadata", "canplay", "play", "pause", "waiting", "playing", "seeking", "seeked", "timeupdate", "ended", "volumechange"]) {
    media.addEventListener(type, () => seen.push(type));
  }
  const sent = () => postMessage.mock.calls.map(([message]) => {
    if (typeof message !== "string") return message;
    const { func, args } = JSON.parse(message);
    return [func, ...args];
  });
  const state = (info: number) => media.receive({ event: "onStateChange", info });
  const info = (value: Record<string, unknown>) => media.receive({ event: "infoDelivery", info: value });
  const ready = () => media.receive({ event: "initialDelivery", info: { duration: 2663, currentTime: 0, playerState: 5 } });
  return { media, seen, sent, state, info, ready, forget: () => { seen.length = 0; postMessage.mockClear(); } };
}

describe("a YouTube player as a <video>", () => {
  it("is loaded once the player answers, whichever is first", () => {
    const { media, seen, ready } = start();
    media.src = SRC;
    media.load();
    expect(media.currentSrc).toBe("");
    ready();
    expect(media.currentSrc).toBe(SRC);
    expect(media.duration).toBe(2663);
    expect(seen).toEqual(["loadedmetadata", "canplay"]);
  });

  it("starts at the saved place, which the player does not know before it plays", async () => {
    const { media, sent, state, info, ready, forget } = start();
    media.src = SRC;
    ready();
    forget();
    media.currentTime = 120;
    await Promise.resolve();
    expect(media.seeking).toBe(false);
    expect(sent()).toEqual([]);
    void media.play();
    expect(sent()).toEqual([["loadVideoById", { videoId: "cZeO_M8GL9A", startSeconds: 120 }]]);
    info({ currentTime: 0, playerState: -1 });
    expect(media.currentTime).toBe(120);
    state(1);
    info({ currentTime: 120.4 });
    expect(media.currentTime).toBe(120.4);
  });

  it("plays and pauses at once, and follows the player", () => {
    const { media, seen, sent, state, ready, forget } = start();
    media.src = SRC;
    ready();
    forget();
    void media.play();
    expect(media.paused).toBe(false);
    state(3);
    state(1);
    expect(seen).toEqual(["play", "waiting", "waiting", "playing"]);
    expect(media.readyState).toBe(4);
    forget();
    media.pause();
    state(2);
    expect(sent()).toEqual([["pauseVideo"]]);
    expect(seen.filter((type) => type === "pause")).toHaveLength(1);
  });

  it("does not jump back while the player looks for the new place", () => {
    const { media, seen, sent, state, info, ready, forget } = start();
    media.src = SRC;
    ready();
    void media.play();
    state(1);
    info({ currentTime: 10 });
    forget();
    media.currentTime = 900;
    expect(sent()).toEqual([["seekTo", 900, true]]);
    info({ currentTime: 10.3 });
    expect(media.currentTime).toBe(900);
    expect(media.seeking).toBe(true);
    info({ currentTime: 900.2 });
    expect(media.seeking).toBe(false);
    expect(seen).toEqual(["seeking", "seeked", "timeupdate"]);
  });

  it("ends once, at the end", () => {
    const { media, seen, state, info, ready, forget } = start();
    media.src = SRC;
    ready();
    void media.play();
    state(1);
    info({ currentTime: 2661 });
    forget();
    state(0);
    info({ playerState: 0, currentTime: 2662 });
    expect(seen).toEqual(["timeupdate", "pause", "ended"]);
    expect([media.ended, media.paused, media.currentTime]).toEqual([true, true, 2663]);
  });

  it("keeps the exact volume, and sends whole ones only when they change", () => {
    const { media, sent, ready, forget } = start();
    media.volume = 0.5;
    expect(sent()).toEqual([]);
    ready();
    expect(sent()).toEqual([["unMute"], ["setVolume", 50]]);
    forget();
    media.volume = 0.502;
    expect(media.volume).toBe(0.502);
    expect(sent()).toEqual([]);
    media.muted = true;
    expect(sent()).toEqual([["mute"]]);
  });

  it("leaves the episode's place alone during an advertisement", () => {
    const { media, seen, state, info, ready, forget } = start();
    media.src = SRC;
    ready();
    void media.play();
    media.receive({ kurogane: "youtube", ad: true });
    forget();
    state(3);
    info({ currentTime: 7, duration: 15 });
    expect([media.currentTime, media.duration]).toEqual([0, 2663]);
    expect(seen).toEqual([]);
  });

  it("offers the qualities and subtitles the player has", () => {
    const { media, sent, info, ready, forget } = start();
    ready();
    info({ availableQualityLevels: ["hd1080", "large", "auto"] });
    expect(media.qualities).toEqual([{ name: "hd1080", height: 1080 }, { name: "large", height: 480 }]);
    forget();
    media.quality = "hd1080";
    media.receive({ kurogane: "youtube", captions: [{ language: "ar", label: "Arabic" }, { language: "en", label: "English" }] });
    const tracks = Array.from(media.textTracks as ArrayLike<{ label: string; mode: string }>);
    expect(tracks.map((track) => track.label)).toEqual(["Arabic", "English"]);
    tracks[0]!.mode = "showing";
    expect(sent()).toEqual([
      { kurogane: "youtube", quality: "hd1080" },
      { kurogane: "youtube", caption: "" },
      { kurogane: "youtube", caption: "ar" },
    ]);
    media.quality = "auto";
  });
});
