import { describe, expect, it, vi } from "vitest";
import {
  filterLabeledAdultItems,
  isLabeledAdultContent,
  type MaturityMetadata,
} from "./content-visibility";

const kitsuAdult: MaturityMetadata = {
  provider: "kitsu",
  ageRating: "R18",
  maturityRating: {
    value: "R18",
    region: null,
    source: "kitsu",
    sourceId: "123",
  },
  nsfw: false,
};

describe("maturity visibility policy", () => {
  it("hides an explicitly NSFW title even when no age rating is available", () => {
    expect(isLabeledAdultContent({
      provider: "kitsu",
      ageRating: null,
      maturityRating: null,
      nsfw: true,
    })).toBe(true);
  });

  it("recognizes an explicit Kitsu 18+ maturity label", () => {
    expect(isLabeledAdultContent(kitsuAdult)).toBe(true);
  });

  it("keeps missing ratings and missing NSFW flags unclassified", () => {
    expect(isLabeledAdultContent(null)).toBe(false);
    expect(isLabeledAdultContent({
      provider: "kitsu",
      ageRating: null,
      maturityRating: null,
      nsfw: null,
    })).toBe(false);
  });

  it("does not translate a generic R label or another provider's R18 label", () => {
    expect(isLabeledAdultContent({
      provider: "kitsu",
      ageRating: "R",
      maturityRating: {
        value: "R",
        region: null,
        source: "kitsu",
        sourceId: "456",
      },
      nsfw: false,
    })).toBe(false);
    expect(isLabeledAdultContent({
      provider: "other-provider",
      ageRating: "R18",
      maturityRating: {
        value: "R18",
        region: "US",
        source: "other-provider",
        sourceId: "789",
      },
      nsfw: false,
    })).toBe(false);
  });

  it("filters explicit adult labels but leaves unknown titles visible", async () => {
    const lookup = vi.fn(async (title: string): Promise<MaturityMetadata | null> => {
      if (title === "adult") return kitsuAdult;
      if (title === "unknown") return null;
      return {
        provider: "kitsu",
        ageRating: "PG",
        maturityRating: {
          value: "PG",
          region: null,
          source: "kitsu",
          sourceId: "234",
        },
        nsfw: false,
      };
    });

    await expect(filterLabeledAdultItems(
      ["adult", "unknown", "general"],
      (title) => lookup(title),
    )).resolves.toEqual(["unknown", "general"]);
  });

  it("continues to show a title when its metadata provider fails", async () => {
    await expect(filterLabeledAdultItems(
      ["unavailable"],
      async () => { throw new Error("Kitsu unavailable"); },
    )).resolves.toEqual(["unavailable"]);
  });

  it("limits concurrent metadata requests", async () => {
    let active = 0;
    let maximum = 0;
    const lookup = async (value: number): Promise<MaturityMetadata | null> => {
      active += 1;
      maximum = Math.max(maximum, active);
      await Promise.resolve();
      active -= 1;
      return value === 2 ? kitsuAdult : null;
    };

    await expect(filterLabeledAdultItems([1, 2, 3, 4, 5, 6], lookup, 2))
      .resolves.toEqual([1, 3, 4, 5, 6]);
    expect(maximum).toBeLessThanOrEqual(2);
  });
});
