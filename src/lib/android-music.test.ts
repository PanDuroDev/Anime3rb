import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MusicTrack, PlayableItem } from "./music-api";
import { startAndroidMusic } from "./android-music";
import * as player from "./music-player";

vi.mock("./music-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./music-api")>()),
  musicStream: vi.fn(async () => ({ url: "https://cdn.example/a.mp3", fullLength: true })),
}));

const song = (id: string, source: MusicTrack["source"] = "audius"): PlayableItem => ({
  kind: "track",
  track: { id, source, title: id, artist: "Artist", durationSeconds: 100, fullLength: true, explicit: false },
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const changed = vi.fn();
let stop: (() => void) | undefined;
let hidden = false;

beforeEach(() => {
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  let paused = true;
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(() => paused);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async function (this: HTMLMediaElement) {
    paused = false;
    this.dispatchEvent(new Event("playing"));
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
    paused = true;
    this.dispatchEvent(new Event("pause"));
  });
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  changed.mockClear();
  window.Anime3rbAndroid = { setPlayerUiState: () => {}, setPlayerPlaybackActive: () => {}, musicChanged: changed };
  stop = startAndroidMusic();
});
afterEach(() => {
  player.stopMusic();
  stop?.();
  delete window.Anime3rbAndroid;
  vi.restoreAllMocks();
});

it("gives Android the song and takes its buttons", async () => {
  player.playQueue([song("one"), song("two")]);
  await settle();
  expect(changed).toHaveBeenCalled();
  expect(window.__anime3rbMusic!.state()).toMatchObject({ title: "one", playing: true, hasNext: true, duration: 100_000 });
  window.__anime3rbMusic!.run("pause", 0);
  expect(window.__anime3rbMusic!.state()!.playing).toBe(false);
  window.__anime3rbMusic!.run("next", 0);
  await settle();
  expect(window.__anime3rbMusic!.state()).toMatchObject({ title: "two", playing: true, hasNext: false });
  window.__anime3rbMusic!.run("stop", 0);
  expect(window.__anime3rbMusic!.state()).toBeNull();
});

it("passes over YouTube songs only while the app is off the screen", async () => {
  player.playQueue([song("one"), song("youtube:dQw4w9WgXcQ", "youtube"), song("three")]);
  await settle();
  hidden = true;
  player.next();
  await settle();
  expect(player.currentItem()).toMatchObject({ track: { id: "three" } });
  player.previous();
  await settle();
  expect(player.currentItem()).toMatchObject({ track: { id: "one" } });
  hidden = false;
  player.next();
  expect(player.currentItem()).toMatchObject({ track: { source: "youtube" } });
  // YouTube's songs never ask Android to keep them going.
  expect(window.__anime3rbMusic!.state()).toBeNull();
});
