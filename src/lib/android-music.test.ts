import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MusicTrack, PlayableItem } from "./music-api";
import { startAndroidMusic } from "./android-music";
import { setFloatingIsland } from "./floating-island";
import { saveLyricsOffset } from "./lyrics-timing";
import * as player from "./music-player";

vi.mock("./music-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./music-api")>()),
  musicStream: vi.fn(async () => ({ url: "https://cdn.example/a.mp3", fullLength: true })),
  musicLyrics: vi.fn(async () => ({
    synced: [{ timeMs: 1000, text: "First" }, { timeMs: 3000, text: "Second" }],
    plain: null,
    instrumental: false,
  })),
}));

const { sound, available } = vi.hoisted(() => ({ sound: vi.fn(), available: vi.fn() }));
vi.mock("./youtube-provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./youtube-provider")>()),
  youTubeSound: sound,
  soundAvailable: available,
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
  available.mockReturnValue(true);
  URL.createObjectURL = vi.fn(() => "blob:song");
  URL.revokeObjectURL = vi.fn();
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
afterEach(async () => {
  player.stopMusic();
  // The stopped song fades out first.
  await new Promise((resolve) => setTimeout(resolve, 450));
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

const youTube = song("youtube:dQw4w9WgXcQ", "youtube");

it("plays YouTube songs from yt-dlp while the app is off the screen", async () => {
  sound.mockResolvedValue(new Blob(["x"]));
  player.playQueue([song("one"), youTube]);
  await settle();
  hidden = true;
  player.next();
  // Kept awake while the song is fetched, or Android would stop the page.
  expect(window.__anime3rbMusic!.state()).toMatchObject({ id: "youtube:dQw4w9WgXcQ", playing: true });
  await settle();
  expect(window.__anime3rbMusic!.state()).toMatchObject({ playing: true });
});

it("passes over YouTube songs off the screen when yt-dlp isn't working", async () => {
  available.mockReturnValue(false);
  player.playQueue([song("one"), youTube, song("three")]);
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
  // YouTube's own player stops off the screen, so Android isn't asked to keep it going.
  expect(window.__anime3rbMusic!.state()).toBeNull();
});

it("sends the island the lines with their times, and asks for the permission once", async () => {
  const askForIsland = vi.fn();
  window.Anime3rbAndroid!.canShowIsland = () => false;
  window.Anime3rbAndroid!.askForIsland = askForIsland;
  expect(window.__anime3rbMusic!.wantsIsland()).toBe(false);
  setFloatingIsland(true);
  expect(askForIsland).toHaveBeenCalledOnce();
  expect(window.__anime3rbMusic!.wantsIsland()).toBe(true);
  expect(window.__anime3rbMusic!.wantsIsland()).toBe(false);
  player.playQueue([song("sung")]);
  await settle();
  await settle();
  expect(window.__anime3rbMusic!.state()).toMatchObject({
    id: "sung",
    island: true,
    lines: [{ at: 750, text: "First" }, { at: 2750, text: "Second" }],
  });
  setFloatingIsland(false);
  expect(window.__anime3rbMusic!.state()!.island).toBe(false);
});

it("tells the island when the lyrics' timing changes", async () => {
  window.Anime3rbAndroid!.canShowIsland = () => true;
  setFloatingIsland(true);
  player.playQueue([song("timed")]);
  await settle();
  await settle();
  changed.mockClear();
  saveLyricsOffset("timed", 500);
  expect(changed).toHaveBeenCalledOnce();
  expect(window.__anime3rbMusic!.state()!.lines[0]).toEqual({ at: 1250, text: "First" });
  saveLyricsOffset("timed", undefined);
  setFloatingIsland(false);
});

it("gives Android no Next or Previous for a station", async () => {
  player.playQueue([
    { kind: "station", station: { id: "radio:a", name: "A", tags: [], url: "https://radio.example/a" } },
    song("after"),
  ]);
  await settle();
  expect(window.__anime3rbMusic!.state()).toMatchObject({ id: "radio:a", live: true, hasNext: false });
});
