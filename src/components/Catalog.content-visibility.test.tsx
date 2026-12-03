import { beforeEach, expect, it, vi } from "vitest";
import { animeMetadata, type AnimeMetadata, type Card } from "../lib/api";
import { setPreference } from "../lib/preferences";
import { render, screen, waitFor } from "../test/test-utils";
import { CardGrid, Rail } from "./Catalog";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, animeMetadata: vi.fn() };
});

const adultMetadata: AnimeMetadata = {
  year: null,
  season: null,
  studio: null,
  status: null,
  score: null,
  provider: "kitsu",
  providerId: "123",
  ageRating: "R18",
  maturityRating: {
    value: "R18",
    region: null,
    source: "kitsu",
    sourceId: "123",
  },
  nsfw: false,
};

const cards: Card[] = [
  { name: "Adult title", url: "https://anime3rb.com/titles/adult-title", image: "" },
  { name: "Unclassified title", url: "https://anime3rb.com/titles/unclassified-title", image: "" },
];

beforeEach(() => {
  localStorage.clear();
  vi.mocked(animeMetadata).mockReset();
  setPreference("hideAdultContent", true);
  vi.mocked(animeMetadata).mockImplementation(async (_url, name) =>
    name === "Adult title" ? adultMetadata : null
  );
});

it("applies the visibility policy to catalog grids without guessing missing ratings", async () => {
  render(<CardGrid items={cards} open={vi.fn()} />);

  await waitFor(() => expect(screen.queryByText("Adult title")).toBeNull());
  expect(screen.getByText("Unclassified title")).toBeTruthy();
});

it("applies the same visibility policy to horizontal shelves", async () => {
  render(<Rail title="Related titles" items={cards} open={vi.fn()} />);

  await waitFor(() => expect(screen.queryByText("Adult title")).toBeNull());
  expect(screen.getByText("Unclassified title")).toBeTruthy();
});

it("does not query maturity metadata when the user disables the filter", async () => {
  setPreference("hideAdultContent", false);
  render(<CardGrid items={cards} open={vi.fn()} />);

  expect(screen.getByText("Adult title")).toBeTruthy();
  expect(screen.getByText("Unclassified title")).toBeTruthy();
  expect(animeMetadata).not.toHaveBeenCalled();
});
