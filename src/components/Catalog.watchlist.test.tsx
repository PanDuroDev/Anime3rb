import { beforeEach, expect, it, vi } from "vitest";
import { CardGrid } from "./Catalog";
import { readPersonalLibrary, removePersonalLibraryRecord } from "../lib/personal-library";
import { render, screen, userEvent } from "../test/test-utils";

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
