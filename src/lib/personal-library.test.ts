import { describe, expect, it, vi } from "vitest";
import {
  PERSONAL_LIBRARY_STORAGE_KEY,
  PERSONAL_LIBRARY_VERSION,
  canonicalAnimeLibraryUrl,
  createPersonalLibraryStore,
  type PersonalLibraryStorage,
} from "./personal-library";

function createMemoryStorage(initialValue: string | null = null) {
  let value = initialValue;
  const storage: PersonalLibraryStorage = {
    getItem: vi.fn(() => value),
    setItem: vi.fn((_key: string, nextValue: string) => {
      value = nextValue;
    }),
  };

  return {
    storage,
    readRaw: () => value,
  };
}

const anime = {
  url: "https://anime3rb.com/titles/one-piece",
  name: "One Piece",
  image: "https://cdn.example/one-piece.jpg",
};

describe("personal library storage", () => {
  it("normalizes title URLs into one stable identity", () => {
    expect(
      canonicalAnimeLibraryUrl(
        "https://www.anime3rb.com/titles/One-Piece/?ref=home#details",
      ),
    ).toBe("https://anime3rb.com/titles/one-piece");

    expect(canonicalAnimeLibraryUrl("http://anime3rb.com/titles/one-piece")).toBeNull();
    expect(canonicalAnimeLibraryUrl("https://anime3rb.com/episode/one-piece/1")).toBeNull();
    expect(canonicalAnimeLibraryUrl("https://example.com/titles/one-piece")).toBeNull();
  });

  it("merges duplicate identities and list memberships instead of duplicating records", () => {
    const { storage } = createMemoryStorage();
    let timestamp = 100;
    const store = createPersonalLibraryStore(storage, { now: () => timestamp++ });

    const favorite = store.add({ ...anime, lists: ["favorites"] });
    const duplicate = store.add({
      ...anime,
      url: "https://www.anime3rb.com/titles/ONE-PIECE?from=search",
      lists: ["watchlist"],
    });

    expect(duplicate.url).toBe(anime.url);
    expect(duplicate.lists).toEqual(["favorites", "watchlist"]);
    expect(duplicate.addedAt).toBe(favorite.addedAt);
    expect(store.read()).toHaveLength(1);
  });

  it("persists records so a fresh store can read them after restart", () => {
    const { storage } = createMemoryStorage();
    const firstRun = createPersonalLibraryStore(storage, { now: () => 123 });
    firstRun.add({ ...anime, lists: ["watchlist"] });

    const afterRestart = createPersonalLibraryStore(storage);
    expect(afterRestart.read()).toEqual([
      {
        ...anime,
        lists: ["watchlist"],
        addedAt: 123,
        updatedAt: 123,
      },
    ]);
    expect(storage.setItem).toHaveBeenCalledWith(
      PERSONAL_LIBRARY_STORAGE_KEY,
      expect.stringContaining('"version":1'),
    );
  });

  it("updates metadata and memberships and removes by canonical identity", () => {
    const { storage } = createMemoryStorage();
    const store = createPersonalLibraryStore(storage, { now: () => 200 });
    store.add({ ...anime, lists: ["favorites", "watchlist"] });

    const updated = store.update(
      "https://www.anime3rb.com/titles/ONE-PIECE/",
      { name: "One Piece (Updated)", lists: ["favorites"] },
    );

    expect(updated?.name).toBe("One Piece (Updated)");
    expect(updated?.lists).toEqual(["favorites"]);
    expect(store.remove(anime.url)).toBe(true);
    expect(store.remove(anime.url)).toBe(false);
    expect(store.read()).toEqual([]);
  });

  it("migrates version zero records and writes the current version", () => {
    const legacy = JSON.stringify({
      version: 0,
      items: [
        {
          animeUrl: "https://www.anime3rb.com/titles/one-piece?source=legacy",
          title: "One Piece",
          posterUrl: anime.image,
          favorite: true,
          watchlist: true,
          createdAt: 10,
          updatedAt: 15,
        },
      ],
    });
    const { storage, readRaw } = createMemoryStorage(legacy);
    const store = createPersonalLibraryStore(storage, { now: () => 50 });

    expect(store.read()).toEqual([
      {
        ...anime,
        lists: ["favorites", "watchlist"],
        addedAt: 10,
        updatedAt: 15,
      },
    ]);
    expect(JSON.parse(readRaw() ?? "null")).toEqual({
      version: PERSONAL_LIBRARY_VERSION,
      records: store.read(),
    });
  });

  it("ignores malformed stored JSON without throwing during startup", () => {
    const { storage } = createMemoryStorage("{not valid json");
    const store = createPersonalLibraryStore(storage);

    expect(() => store.read()).not.toThrow();
    expect(store.read()).toEqual([]);
    expect(() => store.add({ ...anime, lists: ["favorites"] })).not.toThrow();
    expect(store.read()).toHaveLength(1);
  });

  it("filters invalid stored rows and merges stored duplicates", () => {
    const { storage } = createMemoryStorage(JSON.stringify({
      version: 1,
      records: [
        {
          ...anime,
          lists: ["favorites"],
          addedAt: 10,
          updatedAt: 10,
        },
        {
          ...anime,
          url: "https://www.anime3rb.com/titles/ONE-PIECE",
          name: "One Piece updated",
          lists: ["watchlist"],
          addedAt: 9,
          updatedAt: 20,
        },
        { url: "not-a-url", name: "Invalid", lists: ["favorites"] },
      ],
    }));
    const store = createPersonalLibraryStore(storage);

    expect(store.read()).toEqual([
      {
        ...anime,
        name: "One Piece updated",
        lists: ["favorites", "watchlist"],
        addedAt: 9,
        updatedAt: 20,
      },
    ]);
  });

  it("migrates the earlier Watchlist v1 entries shape without losing list membership", () => {
    const { storage, readRaw } = createMemoryStorage(JSON.stringify({
      version: 1,
      entries: [{
        id: "saved-title",
        url: "https://anime3rb.com/titles/saved-title",
        name: "Saved Title",
        image: "saved-poster.webp",
        addedAt: 123,
        collections: ["watchlist", "favorites"],
      }],
    }));
    const store = createPersonalLibraryStore(storage, { now: () => 456 });

    expect(store.read()).toEqual([{
      url: "https://anime3rb.com/titles/saved-title",
      name: "Saved Title",
      image: "saved-poster.webp",
      lists: ["watchlist", "favorites"],
      addedAt: 123,
      updatedAt: 123,
    }]);
    expect(JSON.parse(readRaw() ?? "null")).toEqual({
      version: 1,
      records: store.read(),
    });
  });

  it("does not overwrite data created by a newer schema version", () => {
    const future = JSON.stringify({ version: 2, records: [{ preserved: true }] });
    const { storage, readRaw } = createMemoryStorage(future);
    const store = createPersonalLibraryStore(storage);

    expect(store.read()).toEqual([]);
    expect(() => store.add({ ...anime, lists: ["favorites"] })).toThrow(/newer app version/);
    expect(readRaw()).toBe(future);
    expect(storage.setItem).not.toHaveBeenCalled();
  });
});
