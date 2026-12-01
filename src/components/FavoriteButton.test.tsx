import { beforeEach, expect, it } from "vitest";
import FavoriteButton from "./FavoriteButton";
import { render, screen, userEvent } from "../test/test-utils";
import { readPersonalLibrary } from "../lib/personal-library";

const anime = {
  name: "Favorite Fixture",
  url: "https://anime3rb.com/titles/favorite-fixture",
  image: "",
};

beforeEach(() => {
  localStorage.clear();
});

it("updates every visible favorite action when the same anime is saved or removed", async () => {
  render(
    <>
      <FavoriteButton anime={anime} />
      <FavoriteButton anime={anime} labelled />
    </>,
  );

  const addButtons = screen.getAllByRole("button", { name: "Add Favorite Fixture to Favorites" });
  expect(addButtons).toHaveLength(2);
  expect(addButtons[0].querySelector("svg")).not.toBeNull();
  expect(addButtons[0].textContent).toBe("");
  await userEvent.click(addButtons[0]);

  const removeButtons = screen.getAllByRole("button", { name: "Remove Favorite Fixture from Favorites" });
  expect(removeButtons).toHaveLength(2);
  expect(readPersonalLibrary().some(
    (record) => record.url === anime.url && record.lists.includes("favorites"),
  )).toBe(true);

  await userEvent.click(removeButtons[0]);
  expect(screen.getAllByRole("button", { name: "Add Favorite Fixture to Favorites" })).toHaveLength(2);
  expect(readPersonalLibrary().some((record) => record.url === anime.url)).toBe(false);
});
