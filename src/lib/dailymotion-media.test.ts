import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DailymotionMedia } from "./dailymotion-media";
import { readPageState, type EpisodePageCommand } from "./episode-page";

let sent: EpisodePageCommand[];
let media: DailymotionMedia;
let heard: string[];

const page = (state: Record<string, unknown>) => media.receive(readPageState({ ready: true, duration: 2000, time: 0, ...state })!);

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  heard = [];
  media = new DailymotionMedia((command) => sent.push(command));
  media.src = "https://www.dailymotion.com/video/x8k77uc";
  for (const type of ["loadedmetadata", "play", "playing", "pause", "seeked", "ended", "adchange", "qualitychange", "volumechange"]) {
    media.addEventListener(type, () => heard.push(type));
  }
});
afterEach(() => vi.useRealTimers());

it("holds what the app asks until the page is there, then says it is", () => {
  media.volume = 0.4;
  void media.play();
  expect(sent).toEqual([]);
  page({ time: 300, playing: false, qualities: ["720", "1080"] });
  expect(sent).toEqual([{ volume: 0.4, muted: false }, { play: true }]);
  expect(heard).toContain("loadedmetadata");
  expect(media.duration).toBe(2000);
  expect(media.qualities.map(({ height }) => height)).toEqual([1080, 720]);
  expect(media.currentTime).toBe(300);
});

it("follows the page, but not what it says just after a press", () => {
  page({ time: 10, playing: true });
  expect(media.paused).toBe(false);
  media.pause();
  expect(sent[sent.length - 1]).toEqual({ play: false });
  page({ time: 11, playing: true });
  expect(media.paused).toBe(true);
  vi.advanceTimersByTime(2000);
  page({ time: 11, playing: true });
  expect(media.paused).toBe(false);
});

it("seeks, and lands once the page is near where it was sent", () => {
  page({ time: 10, playing: true });
  media.currentTime = 900;
  expect(sent[sent.length - 1]).toEqual({ seek: 900 });
  page({ time: 11, playing: true });
  expect(media.currentTime).toBe(900);
  expect(media.seeking).toBe(true);
  page({ time: 901, playing: true });
  expect(media.seeking).toBe(false);
  expect(heard).toContain("seeked");
});

it("keeps the episode's time while an ad plays, and ends once", () => {
  page({ time: 500, playing: true });
  page({ time: 3, playing: true, ad: true });
  expect(media.ad).toBe(true);
  expect(media.currentTime).toBe(500);
  page({ time: 500, playing: true });
  page({ time: 2000, ended: true });
  page({ time: 2000, ended: true });
  expect(heard.filter((type) => type === "ended")).toHaveLength(1);
  expect(media.ended && media.paused).toBe(true);
});

it("takes the volume set in Dailymotion's own buttons", () => {
  page({ time: 5, playing: true, volume: 1 });
  vi.advanceTimersByTime(2000);
  page({ time: 6, playing: true, volume: 0.3, muted: true });
  expect([media.volume, media.muted]).toEqual([0.3, true]);
});

it("asks for the quality by its name, Auto by Dailymotion's", () => {
  page({ time: 5 });
  media.quality = "1080";
  media.quality = "auto";
  expect(sent.slice(-2)).toEqual([{ quality: "1080" }, { quality: "default" }]);
});

it("opens the episode again when it is played after its end", () => {
  const replay = vi.fn();
  media.addEventListener("replay", replay);
  page({ time: 2000, ended: true });
  void media.play();
  expect(replay).toHaveBeenCalledTimes(1);
  expect([media.ended, media.paused, media.currentTime]).toEqual([false, false, 0]);
  page({ time: 0, playing: false });
  expect(sent[sent.length - 1]).toEqual({ play: true });
});
