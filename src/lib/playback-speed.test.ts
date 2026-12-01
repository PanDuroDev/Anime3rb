import { expect, it } from "vitest";
import {
  applyPlaybackRate,
  formatPlaybackRate,
  isPlaybackRate,
  PLAYBACK_RATES,
} from "./playback-speed";

it("offers a practical set of standard playback rates", () => {
  expect(PLAYBACK_RATES).toEqual([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]);
  expect(PLAYBACK_RATES.every(isPlaybackRate)).toBe(true);
  expect(formatPlaybackRate(1)).toBe("1×");
  expect(formatPlaybackRate(1.5)).toBe("1.5×");
});

it("applies a supported rate to the active video element", () => {
  const video = document.createElement("video");

  expect(applyPlaybackRate(video, 1.5)).toBe(true);
  expect(video.playbackRate).toBe(1.5);
});

it("rejects unsupported values without changing the active rate", () => {
  const video = document.createElement("video");

  for (const value of [0, -1, 2.5, 3, Number.NaN, Number.POSITIVE_INFINITY, "1.5"]) {
    expect(isPlaybackRate(value)).toBe(false);
    expect(applyPlaybackRate(video, value)).toBe(false);
  }

  expect(video.playbackRate).toBe(1);
});

it("fails safely when a media element rejects the requested rate", () => {
  const video = document.createElement("video");
  Object.defineProperty(video, "playbackRate", {
    configurable: true,
    get: () => 1,
    set: () => {
      throw new Error("playback rate is unsupported");
    },
  });

  expect(applyPlaybackRate(video, 1.5)).toBe(false);
});
