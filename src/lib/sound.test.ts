import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PlayableItem } from "./music-api";
import { createFade } from "./fade";
import { openRing, roomResponse } from "./sound-room";

vi.mock("./music-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./music-api")>()),
  musicStream: vi.fn(async ({ id }: { id: string }) => ({ url: `https://cdn.example/${id}.mp3`, fullLength: true })),
  musicImage: vi.fn(async () => "blob:art"),
}));
vi.mock("./music-downloads", () => ({ downloadedFile: async () => null }));
vi.mock("./music-library", () => ({ localTrackFile: vi.fn(), musicArtUrl: async () => "blob:art", rememberPlayed: vi.fn() }));

const song = (id: string): PlayableItem => ({
  kind: "track", track: { id: `audius:${id}`, source: "audius", title: id, artist: "A", fullLength: true, explicit: false },
});
let media: HTMLMediaElement;
let paused = true;
let time = 0;
let player: typeof import("./music-player");
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const status = () => player.getMusicPlayerState().status;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  localStorage.clear();
  paused = true;
  time = 0;
  const proto = HTMLMediaElement.prototype;
  vi.spyOn(proto, "play").mockImplementation(async function (this: HTMLMediaElement) {
    media = this; paused = false; this.dispatchEvent(new Event("playing"));
  });
  vi.spyOn(proto, "pause").mockImplementation(function (this: HTMLMediaElement) {
    if (paused) return;
    paused = true; this.dispatchEvent(new Event("pause"));
  });
  vi.spyOn(proto, "load").mockImplementation(() => undefined);
  vi.spyOn(proto, "paused", "get").mockImplementation(() => paused);
  vi.spyOn(proto, "duration", "get").mockReturnValue(200);
  vi.spyOn(proto, "currentTime", "get").mockImplementation(() => time);
  vi.spyOn(proto, "currentTime", "set").mockImplementation((value) => { time = value; });
  player = await import("./music-player");
  player.playQueue([song("one"), song("two")]);
  await pass(10);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("shows the pause at once, fades, then stops where it was heard", async () => {
  time = 50;
  player.togglePlay();
  expect(status()).toBe("paused");
  expect(paused).toBe(false);
  await pass(150);
  expect(media.volume).toBeLessThan(0.6);
  expect(media.volume).toBeGreaterThan(0);
  time = 50.4;
  await pass(400);
  expect(paused).toBe(true);
  expect(time).toBe(50);
  expect(player.getMusicPlayerState().volume).toBe(0.8);
  player.togglePlay();
  await pass(400);
  expect(status()).toBe("playing");
  expect(media.volume).toBeCloseTo(0.8);
});

it("comes back when it is pressed again in the fade", async () => {
  player.togglePlay();
  await pass(100);
  player.togglePlay();
  expect(status()).toBe("playing");
  await pass(1000);
  expect(paused).toBe(false);
  expect(media.volume).toBeCloseTo(0.8);
});

it("fades the old song before the next, and never brings it back", async () => {
  player.next();
  expect(player.currentItem()).toMatchObject({ track: { id: "audius:two" } });
  expect(media.src).toContain("one");
  await pass(100);
  player.togglePlay();
  player.togglePlay();
  await pass(1000);
  expect(media.src).toContain("two");
  expect(status()).toBe("playing");
  expect(media.volume).toBeCloseTo(0.8);
});

it("keeps the level under a mute, and stops at once when nothing is heard", async () => {
  player.setVolume(0.5);
  player.setVolume(0);
  expect(player.getMusicPlayerState()).toMatchObject({ volume: 0.5, muted: true });
  player.togglePlay();
  expect(paused).toBe(true);
  player.toggleMute();
  expect(player.getMusicPlayerState()).toMatchObject({ volume: 0.5, muted: false });
});

it("clears a stopped song only after its fade", async () => {
  player.stopMusic();
  expect(status()).toBe("idle");
  expect(media.getAttribute("src")).toContain("one");
  await pass(500);
  expect(media.hasAttribute("src")).toBe(false);
});

it("pauses the video when a song is started over it", async () => {
  const { setScreenPlayer: open } = await import("./screen-player");
  const pause = vi.fn();
  const close = open({ play: vi.fn(), pause });
  player.next();
  expect(pause).toHaveBeenCalledOnce();
  close();
});

it("ends a fade on time when the timer is slowed, and tells what took over", async () => {
  const levels: number[] = [];
  const fade = createFade((level) => levels.push(level));
  const first = fade.to(0, 300);
  await pass(50);
  const second = fade.to(1, 100);
  expect(await first).toBe(false);
  vi.setSystemTime(Date.now() + 5000);
  await pass(16);
  expect(await second).toBe(true);
  expect(levels[levels.length - 1]).toBe(1);
});

it("makes a room that rings down to silence, differently for each ear", () => {
  let seed = 1;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const left = roomResponse(8000, 0, random);
  const right = roomResponse(8000, 1, random);
  const power = (from: number, to: number) => {
    const part = left.slice(from * 8000, to * 8000);
    return part.reduce((sum, value) => sum + value * value, 0) / part.length;
  };
  expect(power(0.1, 0.3)).toBeGreaterThan(power(0.6, 0.8) * 3);
  expect(power(0.6, 0.8)).toBeGreaterThan(power(1.4, 1.6) * 3);
  expect(Math.abs(left[left.length - 1])).toBeLessThan(0.0005);
  expect(left[4000]).not.toBe(right[4000]);
});

it("only fades where the sound can't be caught", () => {
  expect(openRing(new Audio(), 1)).toBeNull();
  const guarded = Object.assign(new Audio(), { captureStream: () => { throw new DOMException("", "SecurityError"); } });
  vi.stubGlobal("AudioContext", class {});
  expect(openRing(guarded, 1)).toBeNull();
  vi.unstubAllGlobals();
});

it("keeps the room open while a song plays, until its fade is over", async () => {
  const room = { setLevel: vi.fn(), swell: vi.fn(), close: vi.fn() };
  const sound = await import("./sound-room");
  const open = vi.spyOn(sound, "openRing").mockReturnValue(room);
  player.setStudioSound(false);
  player.setStudioSound(true);
  expect(open).toHaveBeenCalledOnce();
  player.setVolume(0.4);
  expect(room.setLevel).toHaveBeenLastCalledWith(0.4);
  player.toggleMute();
  expect(room.setLevel).toHaveBeenLastCalledWith(0);
  player.toggleMute();
  player.togglePlay();
  expect(room.swell).toHaveBeenCalledOnce();
  expect(room.close).not.toHaveBeenCalled();
  await pass(500);
  expect(room.close).toHaveBeenCalledOnce();
  player.setStudioSound(false);
  player.togglePlay();
  await pass(500);
  expect(open).toHaveBeenCalledOnce();
  expect(JSON.parse(localStorage.getItem("a3:music-player")!).studio).toBe(false);
});

it("plays a song whose site won't share its sound, and asks that site once", async () => {
  const refused: string[] = [];
  vi.mocked(HTMLMediaElement.prototype.play).mockImplementation(async function (this: HTMLMediaElement) {
    media = this;
    if (this.crossOrigin) {
      refused.push(this.src);
      queueMicrotask(() => this.dispatchEvent(new Event("error")));
      throw new DOMException("Failed to load because no supported source was found.", "NotSupportedError");
    }
    paused = false;
    this.dispatchEvent(new Event("playing"));
  });
  time = 0;
  player.playQueue([song("three"), song("four")]);
  await pass(10_000);
  expect(status()).toBe("playing");
  expect(player.getMusicPlayerState().index).toBe(0);
  expect(media.crossOrigin).toBeNull();
  player.next();
  await pass(2000);
  expect(status()).toBe("playing");
  expect(player.getMusicPlayerState().index).toBe(1);
  expect(refused).toHaveLength(1);
});
