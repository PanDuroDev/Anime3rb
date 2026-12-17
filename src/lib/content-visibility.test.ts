import { describe, expect, it, vi } from "vitest";
import {
  filterFromRememberedVerdicts,
  filterLabeledAdultItems,
  isLabeledAdultContent,
  rememberMaturityVerdict,
  type MaturityMetadata,
} from "./content-visibility";

const kitsuAdult: MaturityMetadata = {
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

describe("maturity visibility policy", () => {
  it("hides explicit NSFW flags even when no age rating exists", () => {
    expect(isLabeledAdultContent({
      provider: "kitsu",
      providerId: "1",
      ageRating: null,
      maturityRating: null,
      nsfw: true,
    })).toBe(true);
  });

  it("recognizes an exact Kitsu R18 label and preserves provenance", () => {
    expect(isLabeledAdultContent(kitsuAdult)).toBe(true);
  });

  it("does not guess missing ratings or translate a generic R label", () => {
    expect(isLabeledAdultContent(null)).toBe(false);
    expect(isLabeledAdultContent({
      provider: "kitsu",
      providerId: "2",
      ageRating: null,
      maturityRating: null,
      nsfw: null,
    })).toBe(false);
    expect(isLabeledAdultContent({
      provider: "kitsu",
      providerId: "3",
      ageRating: "R",
      maturityRating: {
        value: "R",
        region: null,
        source: "kitsu",
        sourceId: "3",
      },
      nsfw: false,
    })).toBe(false);
  });

  it("does not translate another source's rating into Kitsu's system", () => {
    expect(isLabeledAdultContent({
      provider: "another-source",
      providerId: "4",
      ageRating: "R18",
      maturityRating: {
        value: "R18",
        region: "US",
        source: "another-source",
        sourceId: "4",
      },
      nsfw: false,
    })).toBe(false);
  });

  it("rejects mismatched source identifiers rather than trusting stale provenance", () => {
    expect(isLabeledAdultContent({
      ...kitsuAdult,
      providerId: "different-record",
    })).toBe(false);
  });

  it("filters adult titles while retaining unclassified titles", async () => {
    const lookup = vi.fn(async (title: string): Promise<MaturityMetadata | null> => {
      if (title === "adult") return kitsuAdult;
      return null;
    });
    await expect(filterLabeledAdultItems(
      ["adult", "unknown"],
      (title) => lookup(title),
    )).resolves.toEqual(["unknown"]);
  });

  it("keeps titles visible when metadata lookup fails", async () => {
    await expect(filterLabeledAdultItems(
      ["unavailable"],
      async () => { throw new Error("provider unavailable"); },
    )).resolves.toEqual(["unavailable"]);
  });

  it("bounds concurrent metadata lookups", async () => {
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

it("shows a mostly known shelf early, without its unknown and adult titles", () => {
  rememberMaturityVerdict("suitable", false);
  rememberMaturityVerdict("adult", true);
  const items = ["suitable", "adult", "unknown"];
  expect(filterFromRememberedVerdicts(items, (item) => item)).toBeNull();
  expect(filterFromRememberedVerdicts(items, (item) => item, 0.5)).toEqual(["suitable"]);
  expect(filterFromRememberedVerdicts(["suitable", "unknown", "new"], (item) => item, 0.5)).toBeNull();
});
