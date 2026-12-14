import { beforeEach, expect, it, vi } from "vitest";
import FavoritesScreen from "./FavoritesScreen";
import { addPersonalLibraryRecord } from "../lib/personal-library";
import { readPersonalLibrary } from "../lib/personal-library";
import { render, screen, userEvent } from "../test/test-utils";

const savedAnime = {
  name: "Saved Fixture",
  url: "https://anime3rb.com/titles/saved-fixture",
  image: "",
};

beforeEach(() => {
  localStorage.clear();
});

it("shows the empty state when there are no saved titles", async () => {
  render(<FavoritesScreen open={() => undefined} />);
  expect(await screen.findByRole("heading", { name: "No favorites yet" })).toBeTruthy();
});

it("renders saved titles and removes them from the list immediately", async () => {
  addPersonalLibraryRecord({ ...savedAnime, lists: ["favorites"] });
  render(<FavoritesScreen open={() => undefined} />);

  expect(await screen.findByRole("button", { name: "Saved Fixture" })).toBeTruthy();
  await userEvent.click(await screen.findByRole("button", { name: "Remove Saved Fixture from Favorites" }));
  expect(await screen.findByRole("heading", { name: "No favorites yet" })).toBeTruthy();
  expect(readPersonalLibrary().some((record) => record.url === savedAnime.url)).toBe(false);
});

it("opens a selected favorite through the owning navigation callback", async () => {
  addPersonalLibraryRecord({ ...savedAnime, lists: ["favorites"] });
  const open = vi.fn();
  render(<FavoritesScreen open={open} />);

  await userEvent.click(await screen.findByRole("button", { name: "Saved Fixture" }));
  expect(open).toHaveBeenCalledWith(savedAnime.url);
});

it("preserves provider identity and disables navigation until provider routes are available", async () => {
  addPersonalLibraryRecord({
    name: "External Saved Work",
    url: "https://provider.example.test/title/17",
    image: "",
    providerId: "provider-c",
    mediaId: "provider-c:17",
    canonicalWorkId: "kitsu:17",
    lists: ["favorites"],
  });
  const open = vi.fn();
  render(<FavoritesScreen open={open} />);

  const openButton = await screen.findByRole("button", { name: "External Saved Work" });
  expect(openButton.hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "Remove External Saved Work from Favorites" })).toBeTruthy();
  await userEvent.click(openButton);
  expect(open).not.toHaveBeenCalled();
});

it("opens a saved CNo or TopCinema favorite", async () => {
  addPersonalLibraryRecord({
    name: "Saved CNo Movie",
    url: "https://cno.to/movie/414906",
    image: "",
    providerId: "cno",
    mediaId: "cno:movie:414906",
    lists: ["favorites"],
  });
  const open = vi.fn();
  render(<FavoritesScreen open={open} />);

  const openButton = await screen.findByRole("button", { name: "Saved CNo Movie" });
  expect(openButton.hasAttribute("disabled")).toBe(false);
  await userEvent.click(openButton);
  expect(open).toHaveBeenCalledWith("https://cno.to/movie/414906");
});

it("preserves the Watchlist membership when removing a Favorite", async () => {
  const { addPersonalLibraryRecord } = await import("../lib/personal-library");
  addPersonalLibraryRecord({ ...savedAnime, lists: ["favorites", "watchlist"] });
  render(<FavoritesScreen open={() => undefined} />);

  await userEvent.click(await screen.findByRole("button", { name: "Remove Saved Fixture from Favorites" }));
  const saved = readPersonalLibrary().find((record) => record.url === savedAnime.url);
  expect(saved?.lists).toEqual(["watchlist"]);
});
