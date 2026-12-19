import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PlayableItem } from "../../lib/music-api";

vi.mock("../../lib/music-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/music-api")>()),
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
  track: { id: "audius:1", source: "youtube", title: "Gurenge", artist: "LiSA", fullLength: true, explicit: false },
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
  const player = await import("../../lib/music-player");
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

it("holds lyrics timed to another cut until they are synced", async () => {
  const { lyricsMismatch, lyricsOffset } = await import("./MusicPlayer");
  const lyrics = { synced: [], plain: null, instrumental: false, durationSeconds: 236 };
  expect(lyricsMismatch(lyrics, 238)).toBe(false);
  expect(lyricsMismatch(lyrics, 260)).toBe(true);
  expect(lyricsMismatch({ ...lyrics, durationSeconds: null }, 260)).toBe(false);
  expect(lyricsMismatch(lyrics, 0)).toBe(false);
  // A remix as long as the original still doesn't follow the original's times.
  expect(lyricsMismatch({ ...lyrics, otherVersion: true }, 236)).toBe(true);
  localStorage.setItem("music-lyrics-offsets-2", JSON.stringify({ "youtube:x": 4200, "youtube:y": "bad" }));
  expect(lyricsOffset("youtube:x")).toBe(4200);
  expect(lyricsOffset("youtube:y")).toBeUndefined();
  expect(lyricsOffset("youtube:z")).toBeUndefined();
  localStorage.removeItem("music-lyrics-offsets-2");
});


it("dismisses a higher-priority player layer before Now Playing on Escape", async () => {
  const player = await import("../../lib/music-player");
  const { NowPlaying } = await import("./MusicPlayer");
  const {
    BACK_DISMISSAL_PRIORITY,
    dismissTopmostBackDismissal,
    registerBackDismissal,
  } = await import("../../lib/navigation-history");

  await act(async () => { player.playItem(song); });
  await act(async () => { player.setExpanded(true); });
  render(<NowPlaying />);

  const dialog = await screen.findByRole("dialog", { name: "Now Playing" });
  const accountDismiss = vi.fn();
  const unregisterAccountLayer = registerBackDismissal(accountDismiss, BACK_DISMISSAL_PRIORITY.accountMenu);
  const playerDismiss = vi.fn();
  const unregisterPlayerLayer = registerBackDismissal(playerDismiss, BACK_DISMISSAL_PRIORITY.playerMenu);

  fireEvent.keyDown(window, { key: "Escape" });
  expect(playerDismiss).toHaveBeenCalledTimes(1);
  expect(dialog.className).not.toContain("is-closing");

  unregisterPlayerLayer();
  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() => expect(dialog.className).toContain("is-closing"));
  expect(accountDismiss).not.toHaveBeenCalled();
  expect(dismissTopmostBackDismissal()).toBe(true);
  expect(accountDismiss).toHaveBeenCalledTimes(1);
  unregisterAccountLayer();
  act(() => player.stopMusic());
});
