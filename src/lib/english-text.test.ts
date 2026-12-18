import { describe, expect, it } from "vitest";
import {
  englishDescription,
  englishEpisodeName,
  englishGenres,
  englishOnlyProvider,
  englishOr,
} from "./english-text";

// Built from code points so the test source stays English-only.
const arabic = String.fromCodePoint(0x0632, 0x0647, 0x0631, 0x0629);
const mixed = `${String.fromCodePoint(0x0641, 0x064a, 0x0644, 0x0645)} Toy Story 3`;
const ARABIC_PROVIDERS = ["topcinema", "akwam", "arabseed", "wyn", "qesset"];

describe("englishOnlyProvider", () => {
  it("hides Arabic text for Anime3rb and for items with no provider", () => {
    expect(englishOnlyProvider("anime3rb")).toBe(true);
    expect(englishOnlyProvider(undefined)).toBe(true);
    expect(englishOnlyProvider(null)).toBe(true);
    expect(englishOnlyProvider("")).toBe(true);
  });

  it("keeps the text of Arabic providers, unknown providers and legacy rows", () => {
    for (const provider of ARABIC_PROVIDERS) expect(englishOnlyProvider(provider)).toBe(false);
    expect(englishOnlyProvider("legacy")).toBe(false);
    expect(englishOnlyProvider("some-new-provider")).toBe(false);
  });
});

describe("englishOr", () => {
  it("falls back for Arabic text from Anime3rb", () => {
    expect(englishOr(arabic, "Unknown anime")).toBe("Unknown anime");
    expect(englishOr(arabic, "Unknown anime", "anime3rb")).toBe("Unknown anime");
    expect(englishOr(" One Piece ", "Unknown anime", "anime3rb")).toBe("One Piece");
  });

  it("keeps Arabic and mixed text from the other providers", () => {
    for (const provider of ARABIC_PROVIDERS) {
      expect(englishOr(arabic, "Unknown anime", provider)).toBe(arabic);
      expect(englishOr(mixed, "Unknown anime", provider)).toBe(mixed);
    }
  });

  it("still falls back for empty text", () => {
    expect(englishOr("  ", "Unknown anime", "qesset")).toBe("Unknown anime");
    expect(englishOr(null, "Unknown anime", "topcinema")).toBe("Unknown anime");
  });
});

describe("englishDescription", () => {
  it("uses Kitsu's synopsis when Anime3rb's description is Arabic", () => {
    expect(englishDescription(arabic, "An English synopsis.", "anime3rb")).toBe("An English synopsis.");
    expect(englishDescription(arabic, arabic, "anime3rb")).toBe("");
  });

  it("keeps the provider's Arabic description for the other providers", () => {
    for (const provider of ARABIC_PROVIDERS) {
      expect(englishDescription(arabic, "An English synopsis.", provider)).toBe(arabic);
    }
    expect(englishDescription("", "An English synopsis.", "qesset")).toBe("An English synopsis.");
  });
});

describe("englishEpisodeName", () => {
  it("labels Arabic episode names from Anime3rb by number", () => {
    expect(englishEpisodeName(arabic, 5, "anime3rb")).toBe("Episode 5");
    expect(englishEpisodeName(arabic, null)).toBe("Episode");
  });

  it("keeps Arabic episode names from the other providers", () => {
    expect(englishEpisodeName(arabic, 5, "wyn")).toBe(arabic);
  });
});

describe("englishGenres", () => {
  it("drops Arabic genres for Anime3rb only", () => {
    expect(englishGenres(["Action", arabic, " "], "anime3rb")).toEqual(["Action"]);
    expect(englishGenres(["Action", arabic])).toEqual(["Action"]);
    expect(englishGenres(["Action", arabic, " "], "arabseed")).toEqual(["Action", arabic]);
    expect(englishGenres(null, "akwam")).toEqual([]);
  });
});
