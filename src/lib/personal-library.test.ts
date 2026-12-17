import { describe, expect, it, vi } from "vitest";
import {
  PERSONAL_LIBRARY_VERSION,
  canonicalAnimeLibraryUrl,
  createPersonalLibraryStore,
  type PersonalLibraryStorage,
} from "./personal-library";

function createMemoryStorage(initialValue: string | null = null) {
  let value = initialValue;
  const storage: PersonalLibraryStorage = {
    getItem: vi.fn(() => value),
    setItem: vi.fn((_key: string, nextValue: string) => { value = nextValue; }),
  };
  return { storage, readRaw: () => value };
}

const anime = {
  url: "https://anime3rb.com/titles/one-piece",
  name: "One Piece",
  image: "https://cdn.example/one-piece.jpg",
  lists: ["favorites"] as const,
};
const animeExpected = {
  ...anime,
  providerId: "anime3rb",
  mediaId: "anime3rb:one-piece",
  sources: [{
    providerId: "anime3rb",
    mediaId: "anime3rb:one-piece",
    url: anime.url,
  }],
  addedAt: 123,
  updatedAt: 123,
};

describe("provider-aware personal library", () => {
  it("keeps the legacy Anime3rb URL canonicalizer", () => {
    expect(canonicalAnimeLibraryUrl(
      "https://www.anime3rb.com/titles/One-Piece/?ref=home#details",
    )).toBe("https://anime3rb.com/titles/one-piece");
    expect(canonicalAnimeLibraryUrl("http://anime3rb.com/titles/one-piece")).toBeNull();
    expect(canonicalAnimeLibraryUrl("https://example.com/titles/one-piece")).toBeNull();
  });

  it("writes a v2 record with provider and media identity", () => {
    const { storage, readRaw } = createMemoryStorage();
    const store = createPersonalLibraryStore(storage, { now: () => 123 });
    expect(store.add(anime)).toEqual(animeExpected);
    expect(JSON.parse(readRaw() ?? "null")).toEqual({
      version: PERSONAL_LIBRARY_VERSION,
      records: [animeExpected],
    });
    expect(PERSONAL_LIBRARY_VERSION).toBe(2);
  });

  it("merges the same trusted canonical work across providers and retains both source URLs", () => {
    const { storage } = createMemoryStorage();
    let timestamp = 100;
    const store = createPersonalLibraryStore(storage, { now: () => timestamp++ });
    const first = store.add({
      url: "https://anime3rb.com/titles/one-piece",
      name: "One Piece",
      providerId: "anime3rb",
      mediaId: "anime3rb:one-piece",
      canonicalWorkId: "kitsu:12",
      lists: ["favorites"],
    });
    const merged = store.add({
      url: "https://catalog.example.test/work/12",
      name: "One Piece",
      image: "poster.webp",
      providerId: "catalog-b",
      mediaId: "catalog-b:work-12",
      canonicalWorkId: "kitsu:12",
      lists: ["watchlist"],
    });

    expect(store.read()).toHaveLength(1);
    expect(merged.lists).toEqual(["favorites", "watchlist"]);
    expect(merged.addedAt).toBe(first.addedAt);
    expect(merged.sources.map((source) => source.providerId).sort()).toEqual([
      "anime3rb",
      "catalog-b",
    ]);
  });

  it("does not merge different works merely because their display names match", () => {
    const { storage } = createMemoryStorage();
    const store = createPersonalLibraryStore(storage);
    store.add({
      url: "https://a.example.test/title/1",
      name: "Same name",
      providerId: "provider-a",
      mediaId: "provider-a:1",
      lists: ["favorites"],
    });
    store.add({
      url: "https://b.example.test/title/1",
      name: "Same name",
      providerId: "provider-b",
      mediaId: "provider-b:1",
      lists: ["favorites"],
    });
    expect(store.read()).toHaveLength(2);
  });

  it("updates and removes a canonical record using any of its provider URLs", () => {
    const { storage } = createMemoryStorage();
    const store = createPersonalLibraryStore(storage);
    store.add({
      url: "https://a.example.test/title/1",
      name: "Example",
      providerId: "provider-a",
      mediaId: "provider-a:1",
      canonicalWorkId: "kitsu:99",
      lists: ["favorites", "watchlist"],
    });
    store.add({
      url: "https://b.example.test/title/99",
      name: "Example",
      providerId: "provider-b",
      mediaId: "provider-b:99",
      canonicalWorkId: "kitsu:99",
      lists: ["favorites"],
    });

    expect(store.update("https://b.example.test/title/99", {
      name: "Example Updated",
      lists: ["favorites"],
    })?.name).toBe("Example Updated");
    expect(store.remove("https://a.example.test/title/1")).toBe(true);
    expect(store.remove("https://a.example.test/title/1")).toBe(false);
    expect(store.read()).toEqual([]);
  });

  it("migrates v1 records losslessly and stores the v2 provider identity", () => {
    const legacyRecord = {
      url: anime.url,
      name: anime.name,
      image: anime.image,
      lists: ["favorites", "watchlist"],
      addedAt: 10,
      updatedAt: 15,
    };
    const { storage, readRaw } = createMemoryStorage(JSON.stringify({
      version: 1,
      records: [legacyRecord],
    }));
    const store = createPersonalLibraryStore(storage, { now: () => 50 });

    expect(store.read()).toEqual([{
      ...legacyRecord,
      providerId: "anime3rb",
      mediaId: "anime3rb:one-piece",
      sources: [{
        providerId: "anime3rb",
        mediaId: "anime3rb:one-piece",
        url: anime.url,
      }],
    }]);
    expect(JSON.parse(readRaw() ?? "null").version).toBe(2);
  });

  it("migrates the earlier v1 entries/collections shape without losing memberships", () => {
    const { storage } = createMemoryStorage(JSON.stringify({
      version: 1,
      entries: [{
        url: anime.url,
        name: anime.name,
        image: anime.image,
        addedAt: 123,
        collections: ["watchlist", "favorites"],
      }],
    }));
    const store = createPersonalLibraryStore(storage, { now: () => 456 });
    expect(store.read()[0].lists).toEqual(["watchlist", "favorites"]);
    expect(store.read()[0].addedAt).toBe(123);
    expect(store.read()[0].updatedAt).toBe(123);
  });

  it("migrates v0 legacy flags", () => {
    const legacy = JSON.stringify({
      version: 0,
      items: [{
        animeUrl: anime.url,
        title: "One Piece",
        posterUrl: anime.image,
        favorite: true,
        watchlist: true,
        createdAt: 10,
        updatedAt: 15,
      }],
    });
    const { storage } = createMemoryStorage(legacy);
    const store = createPersonalLibraryStore(storage, { now: () => 50 });
    expect(store.read()[0].lists).toEqual(["favorites", "watchlist"]);
    expect(store.read()[0].addedAt).toBe(10);
    expect(store.read()[0].updatedAt).toBe(15);
  });

  it("retains saved provider data without consulting the current provider registry", () => {
    const { storage } = createMemoryStorage(JSON.stringify({
      version: 2,
      records: [{
        url: "https://removed-provider.example/title/7",
        name: "Saved title",
        image: "",
        providerId: "removed-provider",
        mediaId: "removed-provider:7",
        sources: [{
          providerId: "removed-provider",
          mediaId: "removed-provider:7",
          url: "https://removed-provider.example/title/7",
        }],
        lists: ["favorites"],
        addedAt: 1,
        updatedAt: 2,
      }],
    }));
    const store = createPersonalLibraryStore(storage);
    expect(store.read()).toHaveLength(1);
    expect(store.read()[0].providerId).toBe("removed-provider");
  });

  it("merges duplicate stored canonical identities and keeps all memberships", () => {
    const { storage } = createMemoryStorage(JSON.stringify({
      version: 2,
      records: [
        {
          url: "https://a.example.test/1",
          name: "Example",
          image: "",
          providerId: "provider-a",
          mediaId: "provider-a:1",
          canonicalWorkId: "kitsu:20",
          lists: ["favorites"],
          addedAt: 10,
          updatedAt: 10,
        },
        {
          url: "https://b.example.test/20",
          name: "Example Updated",
          image: "poster.webp",
          providerId: "provider-b",
          mediaId: "provider-b:20",
          canonicalWorkId: "kitsu:20",
          lists: ["watchlist"],
          addedAt: 9,
          updatedAt: 20,
        },
      ],
    }));
    const store = createPersonalLibraryStore(storage);
    expect(store.read()).toHaveLength(1);
    expect(store.read()[0].lists).toEqual(["favorites", "watchlist"]);
    expect(store.read()[0].sources).toHaveLength(2);
    expect(store.read()[0].name).toBe("Example Updated");
  });

  it("ignores malformed JSON and preserves future schema data as read-only", () => {
    const malformed = createMemoryStorage("{not valid json");
    expect(createPersonalLibraryStore(malformed.storage).read()).toEqual([]);

    const future = JSON.stringify({ version: 3, records: [{ preserved: true }] });
    const newer = createMemoryStorage(future);
    const store = createPersonalLibraryStore(newer.storage);
    expect(store.read()).toEqual([]);
    expect(() => store.add(anime)).toThrow(/newer app version/);
    expect(newer.readRaw()).toBe(future);
    expect(newer.storage.setItem).not.toHaveBeenCalled();

    // Envelopes we cannot prove we understand must stay byte-for-byte intact
    // instead of being overwritten with an empty store.
    for (const raw of [
      JSON.stringify({ records: [] }),
      JSON.stringify({ version: 2 }),
      JSON.stringify({ version: "2", records: [] }),
    ]) {
      const unknown = createMemoryStorage(raw);
      const unknownStore = createPersonalLibraryStore(unknown.storage);
      expect(unknownStore.read()).toEqual([]);
      expect(() => unknownStore.add(anime)).toThrow(/read-only/);
      expect(unknown.readRaw()).toBe(raw);
    }
  });
  it("refreshes its snapshot when another window changes the profile library", () => {
    const { storage } = createMemoryStorage();
    const store = createPersonalLibraryStore(storage);
    expect(store.read()).toEqual([]);

    storage.setItem("a3:personal-library", JSON.stringify({
      version: PERSONAL_LIBRARY_VERSION,
      records: [{ ...animeExpected }],
    }));

    expect(store.refresh()).toEqual([animeExpected]);
  });

});

describe("unreadable stored library", () => {
  it("keeps a copy of damaged text before the next change starts a fresh library", () => {
    const written = new Map<string, string>();
    const store = createPersonalLibraryStore({
      getItem: (key) => (key === "a3:personal-library" ? "{damaged" : written.get(key) ?? null),
      setItem: (key, value) => { written.set(key, value); },
    });
    store.add(anime);
    expect([...written.entries()].filter(([key]) => key.startsWith("a3:personal-library:corrupt:")))
      .toEqual([[expect.any(String), "{damaged"]]);
  });
});

describe("favourites of a site that moved", () => {
  const record = (host: string, updatedAt = 1) => ({
    url: `https://${host}/series/fringe/`,
    name: "Fringe",
    image: `https://${host}/wp-content/uploads/a.jpg`,
    providerId: "topcinema",
    mediaId: "topcinema:series:fringe",
    sources: [{ providerId: "topcinema", mediaId: "topcinema:series:fringe", url: `https://${host}/series/fringe/` }],
    lists: ["favorites"],
    addedAt: 1,
    updatedAt,
  });
  const libraryOf = (...records: object[]) =>
    createPersonalLibraryStore(createMemoryStorage(JSON.stringify({ version: PERSONAL_LIBRARY_VERSION, records })).storage, { now: () => 9 });

  it("are read once, with the current links", () => {
    expect(libraryOf(record("topcineema.com")).read()).toEqual([record("topcineema.co")]);
    expect(libraryOf(record("topcineema.com", 2), record("topcinema.guru")).read()).toEqual([record("topcineema.co", 2)]);
  });

  it("stay one title when it is added to the watchlist from its new page", () => {
    const store = libraryOf(record("topcineema.com"));
    const { url, name, image } = record("topcineema.co");
    store.add({ url, name, image, lists: ["watchlist"] });
    expect(store.read()).toEqual([{ ...record("topcineema.co", 9), lists: ["favorites", "watchlist"] }]);
  });

  it("are removed by either link", () => {
    for (const host of ["topcineema.com", "topcineema.co"]) {
      for (const target of [record(host).url, { url: record(host).url }]) {
        const store = libraryOf(record("topcineema.com"));
        expect(store.remove(target)).toBe(true);
        expect(store.read()).toEqual([]);
      }
    }
  });
});
