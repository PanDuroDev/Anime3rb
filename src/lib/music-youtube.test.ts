import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { withSavedCharts, type MusicHome, type MusicTrack, type PlayableItem } from "./music-api";
import type { YouTubeEvents } from "./youtube-player";

const tube = vi.hoisted(() => ({
  ready: false,
  loadYouTube: vi.fn(),
  closeYouTube: vi.fn(),
  invoke: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tube.invoke, Channel: class {} }));
vi.mock("./youtube-player", () => ({
  loadYouTube: tube.loadYouTube,
  closeYouTube: tube.closeYouTube,
  youTubeReady: () => tube.ready,
  playYouTube: vi.fn(),
  pauseYouTube: vi.fn(),
  seekYouTube: vi.fn(),
  setYouTubeMuted: vi.fn(),
  setYouTubeVolume: vi.fn(),
}));

const track = (id: string, source: MusicTrack["source"] = "youtube"): MusicTrack =>
  ({ id: `${source}:${id}`, source, title: id, artist: "A", fullLength: true, explicit: false });
const song = (id: string): PlayableItem => ({ kind: "track", track: track(id) });
const events = () => tube.loadYouTube.mock.calls[tube.loadYouTube.mock.calls.length - 1][1] as YouTubeEvents;

let player: typeof import("./music-player");
beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  localStorage.clear();
  tube.ready = false;
  tube.loadYouTube.mockClear();
  tube.invoke.mockReset().mockRejectedValue(new Error("not in the app"));
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  player = await import("./music-player");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const state = () => player.getMusicPlayerState();

it("tries a YouTube player that never loads once more, then says so", async () => {
  player.playItem(song("a"));
  vi.advanceTimersByTime(12_100);
  expect(tube.loadYouTube).toHaveBeenCalledTimes(2);
  expect(state().status).toBe("loading");
  await vi.advanceTimersByTimeAsync(12_100);
  expect(tube.loadYouTube).toHaveBeenCalledTimes(2);
  expect(state().status).toBe("error");
  expect(state().error).toContain("isn't answering");
});

it("plays a song the owner keeps off other players as plain audio, where yt-dlp finds it", async () => {
  const type = new TextEncoder().encode("audio/mp4");
  tube.invoke.mockResolvedValue(new Uint8Array([type.length, ...type, 1, 2, 3]).buffer);
  URL.createObjectURL = vi.fn(() => "blob:song");
  URL.revokeObjectURL = vi.fn();
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  player.playQueue([song("a"), song("b")]);
  events().onError(150);
  await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
  expect(tube.invoke).toHaveBeenCalledWith("music_youtube_audio", { id: "youtube:a", url: null });
  expect(play).toHaveBeenCalledTimes(1);
  expect(state()).toMatchObject({ index: 0, error: null });

  // Where it isn't found, the song is passed over as before.
  tube.invoke.mockRejectedValue(new Error("no yt-dlp"));
  player.playQueue([song("c"), song("d")]);
  events().onError(150);
  await vi.waitFor(() => expect(state().status).toBe("error"));
  expect(state().error).toContain("doesn't allow it");
});

it("readies the next song a little into this one, and starts it without YouTube's player", async () => {
  const type = new TextEncoder().encode("audio/mp4");
  tube.invoke.mockResolvedValue(new Uint8Array([type.length, ...type, 1]).buffer);
  URL.createObjectURL = vi.fn(() => "blob:song");
  URL.revokeObjectURL = vi.fn();
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  player.playQueue([song("e"), song("f")]);
  events().onState(1);
  events().onTime(3, 200);
  expect(tube.invoke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  events().onTime(9, 200);
  await vi.waitFor(() => expect(tube.invoke).toHaveBeenCalledWith("music_youtube_audio", { id: "youtube:f", url: null }));
  await vi.advanceTimersByTimeAsync(50);
  player.next();
  await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
  expect(tube.loadYouTube).toHaveBeenCalledTimes(1);
  expect(tube.closeYouTube).toHaveBeenCalled();
  expect(player.needsScreen()).toBe(false);
});

it("waits for a press when YouTube loaded but may not start by itself", () => {
  player.playItem(song("a"));
  tube.ready = true;
  vi.advanceTimersByTime(12_100);
  expect(state().status).toBe("paused");
});

it("leaves a song that started alone, and resumes one whose player trips", () => {
  player.playItem(song("a"));
  events().onState(1);
  events().onTime(42, 200);
  vi.advanceTimersByTime(20_000);
  expect(tube.loadYouTube).toHaveBeenCalledTimes(1);
  events().onError(5);
  expect(tube.loadYouTube).toHaveBeenCalledTimes(2);
  expect(tube.loadYouTube.mock.calls[1][2]).toMatchObject({ start: 42 });
});

it("doesn't run through the queue while offline", () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  player.playQueue([song("a"), song("b")]);
  events().onError(2);
  vi.advanceTimersByTime(60_000);
  expect(state().index).toBe(0);
  expect(state().error).toContain("offline");
});

it("shows the last charts when YouTube's quota is used up", () => {
  const section = (id: string, tracks: MusicTrack[]) => ({ id, title: id, tracks, stations: [] });
  const good: MusicHome = { sections: [section("top-tracks", [track("a")]), section("anime-themes", [track("1", "animethemes")])], unavailable: [] };
  const bad: MusicHome = { sections: [section("trending-audius", [track("x", "audius")])], unavailable: ["youtube", "animethemes"] };
  const now = Date.now();
  expect(withSavedCharts(bad, "SA", now)).toBe(bad);
  withSavedCharts(good, "SA", now);
  const shown = withSavedCharts(bad, "SA", now + 1000);
  expect(shown.sections.map((item) => item.id)).toEqual(["top-tracks", "trending-audius"]);
  expect(shown.unavailable).toEqual(["animethemes"]);
  expect(withSavedCharts(bad, "JP", now + 1000)).toBe(bad);
  expect(withSavedCharts(bad, "SA", now + 8 * 24 * 3600 * 1000)).toBe(bad);
});
