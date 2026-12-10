import { beforeEach, expect, it, vi } from "vitest";
import { CardGrid } from "./Catalog";
import { readPersonalLibrary, removePersonalLibraryRecord } from "../lib/personal-library";
import { render, screen, userEvent } from "../test/test-utils";
import { fireEvent } from "@testing-library/react";

vi.mock("./Img", () => ({
  Img: ({ src }: { src?: string }) => <span>{src || "missing artwork"}</span>,
}));
beforeEach(() => {
  for (const entry of readPersonalLibrary()) removePersonalLibraryRecord(entry.url);
  localStorage.clear();
});

it("adds and removes a title from the Watchlist on catalogue cards", async () => {
  render(<CardGrid items={[{
    name: "Catalog Fixture",
    url: "https://anime3rb.com/titles/catalog-fixture",
    image: "",
  }]} open={vi.fn()} />);
  await userEvent.click(await screen.findByRole("button", { name: "Add to Watchlist" }));
  expect(readPersonalLibrary()[0].name).toBe("Catalog Fixture");
  await userEvent.click(screen.getByRole("button", { name: "Remove from Watchlist" }));
  expect(readPersonalLibrary()).toEqual([]);
});


it("opens compact Favorites and Watchlist actions from a phone card context gesture", async () => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockReturnValue({ matches: true, media: "(pointer: coarse)" }),
  });
  render(<CardGrid items={[{
    name: "Long Press Fixture",
    url: "https://anime3rb.com/titles/long-press-fixture",
    image: "",
  }]} open={vi.fn()} />);
  const cardTitle = await screen.findByText("Long Press Fixture", { exact: true });
  const card = cardTitle.closest("button");
  if (!card) throw new Error("Expected the anime card button to exist");
  fireEvent.contextMenu(card);
  expect(screen.getByRole("menu", { name: "Actions for Long Press Fixture" })).toBeTruthy();
  await userEvent.click(screen.getByRole("menuitem", { name: "Add to Watchlist" }));
  expect(readPersonalLibrary().some((entry) => entry.name === "Long Press Fixture")).toBe(true);
  fireEvent.contextMenu(card);
  await userEvent.click(screen.getByRole("menuitem", { name: "Add to Favorites" }));
  expect(readPersonalLibrary().some((entry) => entry.name === "Long Press Fixture" && entry.lists.includes("favorites"))).toBe(true);
});
