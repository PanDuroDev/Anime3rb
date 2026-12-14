import { describe, expect, it } from "vitest";
import type { BrowseFilterOptions, Card } from "./api";
import {
  discoverPlans,
  findSortValue,
  genreValueForLabel,
  MAX_GENRE_SHELVES,
  SHELF_SIZE,
  shelfItems,
  spotlightPick,
} from "./home-sections";

const filters: BrowseFilterOptions = {
  genres: ["action", "romance", "comedy", "fantasy", "adventure", "sci-fi", "slice-of-life", "sports", "harem"]
    .map((value) => ({ value, label: value })),
  types: ["tv", "movie", "ova"].map((value) => ({ value, label: value })),
};
const sorts = [
  { value: "addition_date", label: "" },
  { value: "release_date", label: "" },
  { value: "rate", label: "" },
];
const card = (index: number): Card => ({ name: `Anime ${index}`, url: `https://anime3rb.com/titles/a-${index}`, image: "" });

describe("discoverPlans", () => {
  it("builds top rated, new releases, movies and genre shelves from the provider options", () => {
    const plans = discoverPlans(filters, sorts);
    expect(plans.slice(0, 3).map((plan) => plan.key)).toEqual(["top-rated", "new-releases", "movies"]);
    expect(plans[0]).toMatchObject({ sortValue: "rate", ascending: false });
    // "See all" opens Browse sorted the same way.
    expect(plans[0].seeAll).toEqual({ genre: null, catalogType: null, sort: "rate" });
    expect(plans[1]).toMatchObject({ sortValue: "release_date", ascending: false, seeAll: { sort: "release_date" } });
    expect(plans[2]).toMatchObject({ filters: { genre: null, catalogType: "movie" }, seeAll: { genre: null, catalogType: "movie" } });

    const genres = plans.filter((plan) => plan.key.startsWith("genre-"));
    expect(genres).toHaveLength(MAX_GENRE_SHELVES);
    expect(genres[0]).toMatchObject({ title: "Action anime", filters: { genre: "action", catalogType: null } });
    expect(genres.map((plan) => plan.filters.genre)).not.toContain("harem");
    expect(genres.find((plan) => plan.filters.genre === "sci-fi")?.title).toBe("Sci-Fi anime");
  });

  it("skips shelves the provider cannot serve", () => {
    expect(discoverPlans(null, [])).toEqual([]);
    expect(discoverPlans({ genres: [], types: [{ value: "tv", label: "" }] }, [{ value: "title", label: "" }])).toEqual([]);
  });

  it("tolerates missing or partial provider data", () => {
    expect(discoverPlans({} as BrowseFilterOptions, undefined)).toEqual([]);
    expect(genreValueForLabel({} as BrowseFilterOptions, "Action")).toBeNull();
  });

  it("matches sort values by their slug", () => {
    expect(findSortValue([{ value: "score", label: "" }], [/^rate$/, /score/])).toBe("score");
    expect(findSortValue([{ value: "title", label: "" }], [/rate/])).toBeNull();
  });
});

describe("genreValueForLabel", () => {
  it("maps English genre labels back to Browse values", () => {
    expect(genreValueForLabel(filters, "Slice of Life")).toBe("slice-of-life");
    expect(genreValueForLabel(filters, "Sci-Fi")).toBe("sci-fi");
    expect(genreValueForLabel(filters, "Action")).toBe("action");
    expect(genreValueForLabel(filters, "Mecha")).toBeNull();
    expect(genreValueForLabel(null, "Action")).toBeNull();
  });
});

describe("shelfItems", () => {
  it("removes duplicates and the excluded title and caps the shelf", () => {
    const items = [card(1), card(1), card(2), ...Array.from({ length: 40 }, (_, index) => card(index + 3))];
    const shelf = shelfItems(items, card(2).url);
    expect(shelf).toHaveLength(SHELF_SIZE);
    expect(shelf.map((item) => item.url)).not.toContain(card(2).url);
    expect(new Set(shelf.map((item) => item.url)).size).toBe(SHELF_SIZE);
  });
});

describe("spotlightPick", () => {
  it("keeps the same title for a whole day and changes it the next day", () => {
    const items = Array.from({ length: 8 }, (_, index) => card(index));
    const morning = spotlightPick(items, new Date(2026, 11, 13, 8));
    expect(spotlightPick(items, new Date(2026, 11, 13, 23))).toBe(morning);
    expect(spotlightPick(items, new Date(2026, 11, 14, 8))).not.toBe(morning);
    expect(spotlightPick([])).toBeNull();
  });
});
