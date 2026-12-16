import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PlayableItem } from "../lib/music-api";

vi.mock("../lib/music-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/music-api")>()),
  musicStream: vi.fn(async () => ({ url: "https://cdn.example/a.mp3", fullLength: true })),
  musicLyrics: vi.fn(async () => null),
}));

const song = (id: number): PlayableItem => ({
  kind: "track",
  track: { id: `audius:${id}`, source: "audius", title: `Song ${id}`, artist: "Artist", fullLength: true, explicit: false },
});

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event("playing"));
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function start() {
  const player = await import("../lib/music-player");
  const { default: PhoneIsland } = await import("./PhoneIsland");
  await act(async () => player.playQueue([song(1), song(2), song(3)]));
  await act(async () => { render(<PhoneIsland />); });
  return player;
}

it("opens on a tap and changes repeat and shuffle", async () => {
  const player = await start();
  fireEvent.click(screen.getByRole("button", { name: "Show controls: Song 1" }));
  fireEvent.click(screen.getByRole("button", { name: "Repeat: off" }));
  expect(player.getMusicPlayerState().repeat).toBe("all");
  fireEvent.click(screen.getByRole("button", { name: "Repeat: all" }));
  expect(screen.getByRole("button", { name: "Repeat: one song" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Shuffle" }));
  expect(player.getMusicPlayerState().shuffle).toBe(true);
  // A tap on the page closes it again.
  fireEvent.pointerDown(document.body);
  expect(screen.getByRole("button", { name: "Show controls: Song 1" })).toBeTruthy();
});

it("stays away for the song it was closed on and returns with the next", async () => {
  const player = await start();
  fireEvent.click(screen.getByRole("button", { name: /Show controls/ }));
  fireEvent.click(screen.getByRole("button", { name: "Hide until the next song" }));
  expect(screen.queryByRole("button", { name: /Show controls/ })).toBeNull();
  await act(async () => player.jumpTo(1));
  expect(screen.getByRole("button", { name: /Show controls/ })).toBeTruthy();
});
