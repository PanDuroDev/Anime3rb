import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PlayableItem } from "../lib/music-api";

vi.mock("../lib/music-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/music-api")>()),
  musicStream: vi.fn(async () => ({ url: "https://cdn.example/a.mp3", fullLength: true })),
  musicImage: vi.fn(async () => "blob:art"),
  musicLyrics: vi.fn(async () => ({
    synced: [0, 2000, 4000].map((timeMs, index) => ({ timeMs, text: `Line ${index + 1}` })),
    plain: null,
    instrumental: false,
  })),
}));

const song: PlayableItem = {
  kind: "track",
  track: { id: "deezer:1", source: "deezer", title: "Gurenge", artist: "LiSA", fullLength: false, explicit: false },
};
let time = 0;

beforeEach(() => {
  Element.prototype.scrollTo = () => undefined;
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event("playing"));
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event("pause"));
  });
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "currentTime", "get").mockImplementation(() => (time += 0.01));
});
afterEach(() => {
  vi.restoreAllMocks();
});

it("shows paused lyrics without re-rendering on every playback-time read", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const player = await import("../lib/music-player");
  const { NowPlaying } = await import("./MusicPlayer");
  await act(async () => {
    player.playItem(song);
  });
  await act(async () => {
    player.pauseMusic();
    player.setPanel("lyrics");
    player.setExpanded(true);
  });
  render(<NowPlaying />);
  expect(await screen.findByText("Line 1")).toBeTruthy();
  expect(errors.mock.calls.flat().join(" ")).not.toMatch(/Maximum update depth/);
  act(() => player.stopMusic());
});
