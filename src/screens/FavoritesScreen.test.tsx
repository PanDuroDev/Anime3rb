import { beforeEach, expect, it, vi } from "vitest";
import FavoritesScreen from "./FavoritesScreen";
import { addAnimeToCollection } from "../lib/personal-library";
import { render, screen, userEvent } from "../test/test-utils";

const savedAnime = {
  name: "Saved Fixture",
  url: "https://anime3rb.com/titles/saved-fixture",
  image: "",
};

beforeEach(() => {
  localStorage.clear();
});

it("shows a loading state and then a useful empty state", async () => {
  render(<FavoritesScreen open={() => undefined} />);
  expect(screen.getByRole("status", { name: "Loading favorites…" })).toBeTruthy();
  expect(await screen.findByRole("heading", { name: "No favorites yet" })).toBeTruthy();
});

it("renders saved titles and removes them from the list immediately", async () => {
  addAnimeToCollection("favorites", savedAnime, 10);
  render(<FavoritesScreen open={() => undefined} />);

  expect(await screen.findByRole("button", { name: "Saved Fixture" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Remove Saved Fixture from Favorites" }));
  expect(await screen.findByRole("heading", { name: "No favorites yet" })).toBeTruthy();
});

it("opens a selected favorite through the owning navigation callback", async () => {
  addAnimeToCollection("favorites", savedAnime, 10);
  const open = vi.fn();
  render(<FavoritesScreen open={open} />);

  await userEvent.click(await screen.findByRole("button", { name: "Saved Fixture" }));
  expect(open).toHaveBeenCalledWith(savedAnime.url);
});
