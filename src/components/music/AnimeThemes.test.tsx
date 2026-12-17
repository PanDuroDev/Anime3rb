import { expect, it, vi } from "vitest";
import type { MusicTrack } from "../../lib/music-api";
import { act, render, screen } from "../../test/test-utils";
import AnimeThemes from "./AnimeThemes";

const api = vi.hoisted(() => ({ themes: vi.fn() }));
vi.mock("../../lib/music-api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../lib/music-api")>(),
  musicAnimeThemes: api.themes,
}));

it("pages the openings and endings with arrows, like every other shelf", async () => {
  api.themes.mockResolvedValue([1, 2, 3].map((id) => ({
    id: `animethemes:${id}`, source: "animethemes", title: `Song ${id}`, artist: "Artist", artwork: "", durationSeconds: 90,
  }) as unknown as MusicTrack));
  render(<AnimeThemes title="Example" />);
  await screen.findByRole("heading", { name: "Openings and endings" });
  const shelf = screen.getByRole("list");
  // A shelf that fits has nothing to page.
  expect(screen.queryByRole("button", { name: /Scroll Openings/ })).toBeNull();

  Object.defineProperties(shelf, { clientWidth: { value: 300 }, scrollWidth: { value: 900 } });
  act(() => { shelf.dispatchEvent(new Event("scroll")); });
  expect(screen.getByRole("button", { name: "Scroll Openings and endings left" })).toHaveProperty("disabled", true);
  const right = screen.getByRole("button", { name: "Scroll Openings and endings right" });
  expect(right).toHaveProperty("disabled", false);
});
