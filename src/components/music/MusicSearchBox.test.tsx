import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MusicSearchBox, { MUSIC_SUGGESTION_DELAY_MS } from "./MusicSearchBox";

const api = vi.hoisted(() => ({ musicSearch: vi.fn() }));
vi.mock("../../lib/music-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/music-api")>()),
  musicSearch: api.musicSearch,
}));
const player = vi.hoisted(() => ({ playQueue: vi.fn() }));
vi.mock("../../lib/music-player", () => player);
vi.mock("./MusicArt", () => ({ default: () => <span data-testid="art" /> }));

const track = (id: string, title: string, source = "youtube") => ({
  id, source, title, artist: "LiSA", fullLength: true, explicit: false, artwork: null,
});

beforeEach(() => {
  vi.useFakeTimers();
  api.musicSearch.mockReset();
  api.musicSearch.mockResolvedValue({
    tracks: [track("animethemes:1", "Gurenge (OP1)", "animethemes"), track("youtube:x1FV6IrjZCY", "Gurenge")],
    stations: [],
    unavailable: [],
  });
  player.playQueue.mockReset();
});
afterEach(() => vi.useRealTimers());

async function type(text: string) {
  const input = screen.getByRole("combobox", { name: "Search music" });
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(MUSIC_SUGGESTION_DELAY_MS);
  });
  return input;
}

describe("MusicSearchBox", () => {
  it("lists songs while typing, YouTube's first, and plays the one chosen", async () => {
    render(<MusicSearchBox query="" source="all" onSearch={vi.fn()} />);
    await type("gurenge");
    expect(api.musicSearch).toHaveBeenCalledWith("gurenge", undefined);
    const songs = screen.getAllByRole("option").slice(1);
    expect(songs.map((row) => row.getAttribute("aria-label"))).toEqual([
      "Play Gurenge by LiSA",
      "Play Gurenge (OP1) by LiSA",
    ]);
    fireEvent.click(songs[1]);
    expect(player.playQueue).toHaveBeenCalledWith(expect.any(Array), 1);
  });

  it("opens the results page in the source picked in the field", async () => {
    const onSearch = vi.fn();
    render(<MusicSearchBox query="" source="all" onSearch={onSearch} />);
    const input = await type("lisa");
    fireEvent.click(screen.getByRole("button", { name: "Search in: All music" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Radio" }));
    fireEvent.submit(input.closest("form")!);
    expect(onSearch).toHaveBeenCalledWith("lisa", "radio");
  });

  it("waits for a pause in typing before searching", async () => {
    render(<MusicSearchBox query="" source="all" onSearch={vi.fn()} />);
    const input = screen.getByRole("combobox", { name: "Search music" });
    fireEvent.focus(input);
    for (const text of ["l", "li", "lis", "lisa"]) {
      fireEvent.change(input, { target: { value: text } });
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(MUSIC_SUGGESTION_DELAY_MS); });
    expect(api.musicSearch).toHaveBeenCalledTimes(1);
  });
});
