import { useRef } from "react";
import { act, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "../test/test-utils";
import SleepOverlay from "../components/player/SleepOverlay";
import { closeApp } from "./close-app";
import { hasRunningEpisodeDownload } from "./episode-downloads";
import { usePlayerMediaLifecycle } from "./use-player-media-lifecycle";
import {
  allowOneMoreEpisode, endSleepSession, EXPIRY_MS, finishSleepEpisode, getSleepState, IDLE_MS, noteAwake,
  onSleepStop, reportSleepPlayback, resetSleepForTests, setSleepSettings, SLEEP_STORAGE_KEY, SNOOZE_MS,
  sleepVolume, snoozeSleep, wakeFromSleep, WARNING_MS,
} from "./sleep-mode";

vi.mock("./close-app", () => ({ closeApp: vi.fn(async () => undefined) }));
vi.mock("./episode-downloads", () => ({ hasRunningEpisodeDownload: vi.fn(() => false) }));
vi.mock("./music-downloads", () => ({ hasRunningDownload: () => false }));
vi.mock("./api", () => ({
  episode: vi.fn(() => new Promise(() => {})),
  progressEntryFor: vi.fn(),
  progressFor: vi.fn(() => 0),
  saveProgress: vi.fn(),
}));

const VOLUME_KEY = "a3:account:guest:volume";
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  resetSleepForTests();
  vi.mocked(closeApp).mockClear();
  vi.mocked(hasRunningEpisodeDownload).mockReturnValue(false);
});
afterEach(() => {
  delete window.Anime3rbAndroid;
  act(() => resetSleepForTests());
  vi.useRealTimers();
});

const start = () => act(() => {
  setSleepSettings({ enabled: true });
  reportSleepPlayback(true);
});
const watch = (count: number) => act(() => {
  for (let at = 1; at <= count; at += 1) finishSleepEpisode(`e${at}`, true, { play: () => {}, auto: true });
});

it("is off until it is turned on, and ignores damaged settings", () => {
  reportSleepPlayback(true);
  expect(getSleepState().active).toBe(false);
  for (const stored of ["{", "[]", '{"version":1,"enabled":"yes","startVolume":90,"episodeLimit":0}', '{"version":9,"enabled":true}']) {
    localStorage.setItem(SLEEP_STORAGE_KEY, stored);
    resetSleepForTests();
    expect(getSleepState().settings).toEqual({ version: 1, enabled: false, startVolume: 25, episodeLimit: 3 });
  }
});

it("starts at once when it is turned on during playback, and ends when turned off", () => {
  reportSleepPlayback(true);
  setSleepSettings({ enabled: true });
  expect(getSleepState()).toMatchObject({ active: true, cap: 0.25, limit: 3 });
  expect(JSON.parse(localStorage.getItem(SLEEP_STORAGE_KEY)!)).toMatchObject({ enabled: true });
  setSleepSettings({ enabled: false });
  expect(getSleepState().active).toBe(false);
});

it("lowers five points in ten minutes of playback, down to 10%", () => {
  start();
  pass(10 * MINUTE);
  expect(getSleepState().cap).toBeCloseTo(0.2, 2);
  act(() => reportSleepPlayback(true, true));
  pass(10 * MINUTE);
  expect(getSleepState().cap).toBeCloseTo(0.2, 2);
  act(() => reportSleepPlayback(false));
  pass(10 * MINUTE);
  expect(getSleepState().cap).toBeCloseTo(0.2, 2);
  act(() => reportSleepPlayback(true));
  pass(60 * MINUTE);
  expect(getSleepState().cap).toBe(0.1);
});

it("is never louder than the user's own volume", () => {
  const sleep = { fading: true, cap: 0.1, startCap: 0.25 };
  expect(sleepVolume(1, sleep)).toBeCloseTo(0.1);
  expect(sleepVolume(0.05, sleep)).toBeCloseTo(0.02);
  expect(sleepVolume(0.8, { ...sleep, fading: false })).toBe(0.8);
});

it("counts an episode once and holds the next one at the limit", () => {
  start();
  const play = vi.fn();
  expect(finishSleepEpisode("a", true, { play, auto: true })).toBe(false);
  expect(finishSleepEpisode("a", false)).toBe(false);
  expect(getSleepState().episodes).toBe(1);
  expect(finishSleepEpisode("b", false)).toBe(false);
  expect(finishSleepEpisode("c", true, { play, auto: true })).toBe(true);
  expect(getSleepState().warning).toMatchObject({ reason: "limit", secondsLeft: 30 });
  expect(play).not.toHaveBeenCalled();
  act(() => allowOneMoreEpisode());
  expect(play).toHaveBeenCalledOnce();
  expect(getSleepState()).toMatchObject({ warning: null, limit: 4 });
  expect(finishSleepEpisode("d", true, { play, auto: true })).toBe(true);
});

it("postpones ten minutes, then asks again", () => {
  start();
  watch(3);
  act(() => snoozeSleep());
  expect(finishSleepEpisode("e4", true, { play: () => {}, auto: true })).toBe(false);
  act(() => reportSleepPlayback(true));
  pass(SNOOZE_MS - 2000);
  expect(getSleepState().warning).toBeNull();
  pass(3000);
  expect(getSleepState().warning?.reason).toBe("limit");
});

it("asks when nothing has played since the last episode, unless someone is awake", () => {
  start();
  act(() => { finishSleepEpisode("a", true); reportSleepPlayback(false); });
  pass(IDLE_MS - 2000);
  expect(getSleepState()).toMatchObject({ warning: null, dim: true });
  pass(3000);
  expect(getSleepState().warning?.reason).toBe("idle");

  resetSleepForTests();
  start();
  act(() => { finishSleepEpisode("a", true); reportSleepPlayback(false); noteAwake(); });
  pass(IDLE_MS * 2);
  expect(getSleepState()).toMatchObject({ warning: null, dim: false });
});

it("does not start again the same night after it was ended, but does the next", () => {
  start();
  act(() => { finishSleepEpisode("a", false); endSleepSession(); });
  act(() => { reportSleepPlayback(false); reportSleepPlayback(true); });
  expect(getSleepState().active).toBe(false);
  act(() => reportSleepPlayback(false));
  pass(EXPIRY_MS + 1000);
  act(() => reportSleepPlayback(true));
  expect(getSleepState()).toMatchObject({ active: true, episodes: 0 });
});

it("begins a new night after a phone slept through the timer", () => {
  start();
  watch(2);
  act(() => reportSleepPlayback(false));
  vi.setSystemTime(Date.now() + 8 * EXPIRY_MS);
  act(() => reportSleepPlayback(true));
  expect(getSleepState()).toMatchObject({ active: true, episodes: 0, cap: 0.25 });
});

it("stops playback after the countdown and closes a computer", async () => {
  render(<SleepOverlay />);
  const stop = vi.fn();
  const off = onSleepStop(stop);
  start();
  watch(3);
  expect(screen.getByRole("alertdialog").textContent).toContain("3 episodes");
  expect(document.activeElement?.textContent).toBe("One more episode");
  pass(WARNING_MS);
  expect(stop).toHaveBeenCalledOnce();
  expect(closeApp).not.toHaveBeenCalled();
  pass(1000);
  expect(closeApp).toHaveBeenCalledOnce();
  off();
});

it("waits for a download, and stays open when someone returns", () => {
  vi.mocked(hasRunningEpisodeDownload).mockReturnValue(true);
  render(<SleepOverlay />);
  start();
  watch(3);
  fireEvent.click(screen.getByRole("button", { name: "Turn off now" }));
  pass(20_000);
  expect(closeApp).not.toHaveBeenCalled();
  act(() => wakeFromSleep());
  vi.mocked(hasRunningEpisodeDownload).mockReturnValue(false);
  pass(20_000);
  expect(closeApp).not.toHaveBeenCalled();
});

it("dims an Android phone and closes only once its screen is off", () => {
  const setPlayerScreenBrightness = vi.fn();
  const clearPlayerScreenBrightness = vi.fn();
  window.Anime3rbAndroid = {
    setPlayerUiState: vi.fn(), setPlayerPlaybackActive: vi.fn(), setPlayerScreenBrightness, clearPlayerScreenBrightness,
  };
  render(<SleepOverlay />);
  start();
  expect(setPlayerScreenBrightness).toHaveBeenLastCalledWith(0.05);
  act(() => reportSleepPlayback(false));
  expect(clearPlayerScreenBrightness).not.toHaveBeenCalled();
  pass(4000);
  expect(clearPlayerScreenBrightness).toHaveBeenCalledOnce();
  act(() => reportSleepPlayback(true));
  watch(3);
  pass(WARNING_MS + 2000);
  expect(setPlayerScreenBrightness).toHaveBeenLastCalledWith(0.01);
  expect(closeApp).not.toHaveBeenCalled();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  fireEvent(document, new Event("visibilitychange"));
  expect(closeApp).toHaveBeenCalledOnce();
  hidden.mockRestore();
});

function Video() {
  const video = useRef<HTMLVideoElement | null>(null);
  const media = usePlayerMediaLifecycle({
    video, url: "https://anime3rb.com/episode/example/1", animeName: "Example", animeImage: "", episodeNumber: 1,
    onProgressSaved: () => {},
  });
  return <><video ref={video} data-testid="video" /><button onClick={media.syncVolume}>sync</button></>;
}

it("fades the video without saving it, and gives the volume back at the end", () => {
  localStorage.setItem(VOLUME_KEY, "0.8");
  render(<Video />);
  const node = screen.getByTestId("video") as HTMLVideoElement;
  expect(node.volume).toBe(0.8);
  start();
  pass(1500);
  expect(node.volume).toBeLessThan(0.8);
  expect(node.volume).toBeGreaterThan(0.25);
  fireEvent.click(screen.getByText("sync"));
  pass(3000);
  expect(node.volume).toBeCloseTo(0.25, 2);
  node.muted = true;
  fireEvent.click(screen.getByText("sync"));
  expect(getSleepState().fading).toBe(true);
  expect(localStorage.getItem(VOLUME_KEY)).toBe("0.8");
  act(() => endSleepSession());
  pass(4000);
  expect(node.volume).toBe(0.8);
});

it("keeps a volume set by hand, and saves it", () => {
  localStorage.setItem(VOLUME_KEY, "0.8");
  render(<Video />);
  const node = screen.getByTestId("video") as HTMLVideoElement;
  start();
  pass(5000);
  const heard: number[] = [];
  node.volume = 0.4;
  const set = vi.spyOn(node, "volume", "set").mockImplementation((value) => { heard.push(value); });
  fireEvent.click(screen.getByText("sync"));
  set.mockRestore();
  expect(heard.every((value) => value === 0.4)).toBe(true);
  pass(20 * MINUTE);
  expect(node.volume).toBe(0.4);
  expect(getSleepState()).toMatchObject({ active: true, fading: false });
  expect(localStorage.getItem(VOLUME_KEY)).toBe("0.4");
});

function Toggle() {
  const video = useRef<HTMLVideoElement | null>(null);
  const media = usePlayerMediaLifecycle({
    video, url: "https://anime3rb.com/episode/example/1", animeName: "Example", animeImage: "", episodeNumber: 1,
    onProgressSaved: () => {},
  });
  return <><video ref={video} data-testid="video" /><button onClick={media.toggle}>toggle</button></>;
}

it("softens the pause of a video and leaves its volume as it was", async () => {
  localStorage.setItem(VOLUME_KEY, "0.8");
  render(<Toggle />);
  const node = screen.getByTestId("video") as HTMLVideoElement;
  let paused = false;
  Object.defineProperty(node, "paused", { get: () => paused });
  node.pause = () => { paused = true; };
  const press = () => fireEvent.click(screen.getByText("toggle"));
  press();
  pass(60);
  expect(paused).toBe(false);
  expect(node.volume).toBeLessThan(0.8);
  // Pressed again within the fade: it goes on.
  press();
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  expect(paused).toBe(false);
  expect(node.volume).toBeCloseTo(0.8);
  press();
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  expect(paused).toBe(true);
  expect(node.volume).toBeCloseTo(0.8);
  expect(localStorage.getItem(VOLUME_KEY)).toBe("0.8");
});
