import { beforeEach, describe, expect, it } from "vitest";
import {
  addAnimeToCollection,
  decodePersonalLibrary,
  hasAnimeInCollection,
  listAnimeInCollection,
  PERSONAL_LIBRARY_STORAGE_KEY,
  readPersonalLibrary,
  removeAnimeFromCollection,
  updateAnimeInLibrary,
} from "./personal-library";

const onePiece = {
  name: "One Piece",
  url: "https://anime3rb.com/titles/one-piece",
  image: "https://cdn.example.test/one-piece.webp",
};

beforeEach(() => {
  localStorage.clear();
});

describe("personal library", () => {
  it("persists favorites and deduplicates canonical anime identities", () => {
    expect(addAnimeToCollection("favorites", onePiece, 10)).toBe(true);
    expect(addAnimeToCollection("favorites", {
      ...onePiece,
      url: "https://www.anime3rb.com/titles/One-Piece",
      image: "",
    }, 20)).toBe(true);
    const favorites = listAnimeInCollection(readPersonalLibrary(), "favorites");
    expect(favorites).toHaveLength(1);
    expect(favorites[0].id).toBe("one-piece");
    expect(favorites[0].url).toBe(onePiece.url);
    expect(favorites[0].updatedAt).toBe(20);
    expect(favorites[0].image).toBe(onePiece.image);
  });

  it("updates metadata without changing collection membership", () => {
    addAnimeToCollection("favorites", onePiece, 10);
    expect(updateAnimeInLibrary(onePiece.url, { name: "One Piece (Updated)" }, 30)).toBe(true);
    const saved = listAnimeInCollection(readPersonalLibrary(), "favorites");
    expect(saved[0].name).toBe("One Piece (Updated)");
    expect(saved[0].collections).toEqual(["favorites"]);
  });

  it("keeps a shared record until its final collection is removed", () => {
    addAnimeToCollection("favorites", onePiece, 10);
    addAnimeToCollection("watchlist", onePiece, 20);
    expect(removeAnimeFromCollection("favorites", onePiece.url, 30)).toBe(true);
    const library = readPersonalLibrary();
    expect(library.records).toHaveLength(1);
    expect(hasAnimeInCollection(library, "favorites", onePiece.url)).toBe(false);
    expect(hasAnimeInCollection(library, "watchlist", "one-piece")).toBe(true);
    expect(removeAnimeFromCollection("watchlist", onePiece.url, 40)).toBe(true);
    expect(readPersonalLibrary().records).toHaveLength(0);
  });

  it("rejects non-canonical anime URLs and unknown identities", () => {
    expect(addAnimeToCollection("favorites", {
      name: "External",
      url: "https://example.com/titles/external",
    })).toBe(false);
    expect(removeAnimeFromCollection("favorites", "not a slug")).toBe(false);
    expect(readPersonalLibrary().records).toHaveLength(0);
  });

  it("safely falls back for malformed, unsupported, and duplicate stored records", () => {
    expect(decodePersonalLibrary("{not-json").records).toEqual([]);
    expect(decodePersonalLibrary(JSON.stringify({ version: 99, records: [] })).records).toEqual([]);
    localStorage.setItem(PERSONAL_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: 1,
      records: [
        { ...onePiece, id: "wrong", collections: ["favorites"], createdAt: 1, updatedAt: 2 },
        { ...onePiece, id: "wrong", name: "Duplicate", collections: ["favorites"], createdAt: 1, updatedAt: 3 },
        { url: "https://example.com/titles/invalid", collections: ["favorites"] },
      ],
    }));
    expect(readPersonalLibrary().records).toHaveLength(1);
    expect(readPersonalLibrary().records[0].id).toBe("one-piece");
    expect(readPersonalLibrary().records[0].name).toBe("Duplicate");
  });

  it("does not throw when stored JSON is invalid and a later save replaces it", () => {
    localStorage.setItem(PERSONAL_LIBRARY_STORAGE_KEY, "broken");
    expect(readPersonalLibrary().records).toEqual([]);
    expect(addAnimeToCollection("favorites", onePiece, 50)).toBe(true);
    expect(readPersonalLibrary().records).toHaveLength(1);
  });
});
