import { beforeEach, expect, it, vi } from "vitest";
import { animeMetadata, type AnimeMetadata, type Card } from "../../lib/api";
import { setPreference } from "../../lib/preferences";
import { render, screen } from "../../test/test-utils";
import { CardGrid, Rail } from "./Catalog";

vi.mock("../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/api")>();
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

it("filters explicit adult content from grids but keeps unclassified titles", async () => {
  render(<CardGrid items={cards} open={vi.fn()} />);

  expect(await screen.findByText("Unclassified title")).toBeTruthy();
  expect(screen.queryByText("Adult title")).toBeNull();
});

it("applies the same visibility policy to horizontal shelves", async () => {
  render(<Rail title="Related titles" items={cards} open={vi.fn()} />);

  expect(await screen.findByText("Unclassified title")).toBeTruthy();
  expect(screen.queryByText("Adult title")).toBeNull();
});

it("passes each card's provider ID to its metadata adapter", async () => {
  const external: Card = {
    name: "External title",
    url: "https://catalog.example/work/42",
    image: "",
    providerId: "catalog-b",
    mediaId: "catalog-b:42",
  };
  vi.mocked(animeMetadata).mockResolvedValue(null);
  render(<CardGrid items={[external]} open={vi.fn()} />);

  expect(await screen.findByText("External title")).toBeTruthy();
  expect(animeMetadata).toHaveBeenCalledWith(external.url, external.name, "catalog-b");
});

it("does not look up ratings when the user disables the filter", () => {
  setPreference("hideAdultContent", false);
  render(<CardGrid items={cards} open={vi.fn()} />);

  expect(screen.getByText("Adult title")).toBeTruthy();
  expect(screen.getByText("Unclassified title")).toBeTruthy();
  expect(animeMetadata).not.toHaveBeenCalled();
});
