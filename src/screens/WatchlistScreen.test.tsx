import { beforeEach, expect, it, vi } from "vitest";
import WatchlistScreen from "./WatchlistScreen";
import {
  addPersonalLibraryRecord,
  readPersonalLibrary,
  removePersonalLibraryRecord,
} from "../lib/personal-library";
import { render, screen, userEvent } from "../test/test-utils";

vi.mock("../components/Img", () => ({
  Img: ({ src, alt }: { src?: string; alt?: string }) => (
    <span data-testid="poster" aria-label={alt}>{src || "missing artwork"}</span>
  ),
}));

function clearPersonalLibrary() {
  for (const entry of readPersonalLibrary()) removePersonalLibraryRecord(entry.url);
  localStorage.clear();
}

beforeEach(clearPersonalLibrary);

const anime = {
  url: "https://anime3rb.com/titles/saved-title",
  name: "Saved Title",
  image: "",
  lists: ["watchlist"] as const,
};

it("shows an empty state and lets users return to Browse", async () => {
  const onBrowse = vi.fn();
  render(<WatchlistScreen open={vi.fn()} onBrowse={onBrowse} />);
  expect(screen.getByRole("heading", { name: "Your watchlist is empty" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Browse anime" }));
  expect(onBrowse).toHaveBeenCalledTimes(1);
});

it("renders locally saved metadata without artwork or a catalogue request", async () => {
  addPersonalLibraryRecord(anime);
  const open = vi.fn();
  render(<WatchlistScreen open={open} onBrowse={vi.fn()} />);
  expect(screen.getByRole("heading", { name: "Watchlist" })).toBeTruthy();
  expect(screen.getByText("Saved Title")).toBeTruthy();
  expect(screen.getByText(/upstream title disappears/i)).toBeTruthy();
  expect(screen.getByTestId("poster").textContent).toBe("missing artwork");
  await userEvent.click(screen.getByRole("button", { name: "Open Saved Title" }));
  expect(open).toHaveBeenCalledWith(anime.url);
});

it("removes only the Watchlist membership when a title is also a Favorite", async () => {
  addPersonalLibraryRecord({
    url: anime.url,
    name: anime.name,
    image: anime.image,
    lists: ["favorites", "watchlist"],
  });
  render(<WatchlistScreen open={vi.fn()} onBrowse={vi.fn()} />);

  await userEvent.click(screen.getByRole("button", { name: "Remove Saved Title from Watchlist" }));

  expect(readPersonalLibrary()).toEqual([expect.objectContaining({
    url: anime.url,
    name: anime.name,
    image: "",
    providerId: "anime3rb",
    mediaId: "anime3rb:saved-title",
    sources: [expect.objectContaining({
      providerId: "anime3rb",
      mediaId: "anime3rb:saved-title",
      url: anime.url,
    })],
    lists: ["favorites"],
    addedAt: expect.any(Number),
    updatedAt: expect.any(Number),
  })]);
});

it("removes one title and leaves the rest of the Watchlist intact", async () => {
  addPersonalLibraryRecord(anime);
  addPersonalLibraryRecord({
    url: "https://anime3rb.com/titles/another-title",
    name: "Another Title",
    lists: ["watchlist"],
  });
  render(<WatchlistScreen open={vi.fn()} onBrowse={vi.fn()} />);

  await userEvent.click(screen.getByRole("button", { name: "Remove Saved Title from Watchlist" }));

  expect(readPersonalLibrary().map(entry => entry.name)).toEqual(["Another Title"]);
  expect(screen.queryByText("Saved Title")).toBeNull();
});
