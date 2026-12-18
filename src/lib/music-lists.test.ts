import { beforeEach, expect, it, vi } from "vitest";
import type { PlayableItem } from "./music-api";

const player = vi.hoisted(() => ({ playQueue: vi.fn(), togglePlay: vi.fn() }));
vi.mock("./music-player", async (importOriginal) => ({ ...(await importOriginal<typeof import("./music-player")>()), ...player }));

const { playOrToggle } = await import("../components/music/MusicLists");

const station = (id: string): PlayableItem => ({ kind: "station", station: { id: `radio:${id}`, name: id, tags: [], url: `https://radio.example/${id}` } });
const song = (id: string): PlayableItem => ({
  kind: "track",
  track: { id: `audius:${id}`, source: "audius", title: id, artist: "A", fullLength: true, explicit: false },
});

beforeEach(() => vi.clearAllMocks());

it("plays a tapped station alone, not the shelf it is on", () => {
  const shelf = [station("a"), station("b"), station("c")];
  playOrToggle(shelf, 1, null);
  expect(player.playQueue).toHaveBeenCalledWith([shelf[1]]);
});

it("queues the songs of a shelf from the tapped one", () => {
  const shelf = [song("a"), song("b")];
  playOrToggle(shelf, 1, null);
  expect(player.playQueue).toHaveBeenCalledWith(shelf, 1);
});

it("pauses or resumes what is already playing", () => {
  playOrToggle([station("a")], 0, "radio:a");
  expect(player.togglePlay).toHaveBeenCalledOnce();
  expect(player.playQueue).not.toHaveBeenCalled();
});
