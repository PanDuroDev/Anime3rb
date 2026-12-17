import { describe, expect, it, vi } from "vitest";
import {
  createProgressStore,
  MAX_PROGRESS_RECORDS,
  PROGRESS_STORAGE_VERSION,
  type ProgressStorage,
} from "./progress-store";

function memoryStorage(initial: string | null = null) {
  let value = initial;
  const storage: ProgressStorage = {
    getItem: vi.fn(() => value),
    setItem: vi.fn((_key: string, next: string) => { value = next; }),
  };
  return { storage, readRaw: () => value };
}

const progress = {
  url: "https://anime3rb.com/episode/one-piece/12",
  name: "Episode 12",
  anime: "One Piece",
  image: "poster.webp",
  time: 240,
  duration: 1200,
  at: 100,
};

describe("provider-aware progress storage", () => {
  it("refreshes its snapshot when another window changes the stored profile progress", () => {
    const { storage } = memoryStorage();
    const store = createProgressStore(storage);
    expect(store.read()).toEqual([]);

    storage.setItem("a3:progress", JSON.stringify({
      version: PROGRESS_STORAGE_VERSION,
      records: [progress],
    }));

    expect(store.refresh()).toEqual([{
      ...progress,
      providerId: "anime3rb",
      mediaId: "anime3rb:one-piece",
      playbackItemId: "anime3rb:one-piece:episode:unknown:12",
    }]);
  });

  it("migrates the v1 array without losing playback or manual status", () => {
    const oldRecord = { ...progress, manualWatched: false };
    const { storage, readRaw } = memoryStorage(JSON.stringify([oldRecord]));
    const store = createProgressStore(storage);
    const [entry] = store.read();

    expect(entry).toMatchObject({
      ...oldRecord,
      providerId: "anime3rb",
      mediaId: "anime3rb:one-piece",
      playbackItemId: "anime3rb:one-piece:episode:unknown:12",
    });
    expect(JSON.parse(readRaw() ?? "null")).toEqual({
      version: PROGRESS_STORAGE_VERSION,
      records: [entry],
    });
  });

  it("re-keys a migrated v1 row by the current provider playback id on first resume", () => {
    const { storage } = memoryStorage(JSON.stringify([progress]));
    const store = createProgressStore(storage);
    const identity = {
      providerId: "anime3rb",
      mediaId: "anime3rb:one-piece",
      playbackItemId: "anime3rb:one-piece:episode:season-1:12",
      mediaUrl: "https://anime3rb.com/titles/one-piece",
    };
    const resumed = store.find(progress.url, identity);

    expect(resumed).toMatchObject(identity);
    expect(resumed?.time).toBe(progress.time);
    expect(store.read()).toHaveLength(1);
    expect(store.read()[0].playbackItemId).toBe(identity.playbackItemId);
  });

  it("upserts by provider, work and playback item instead of a raw URL", () => {
    const { storage } = memoryStorage();
    const store = createProgressStore(storage);
    store.save({
      ...progress,
      providerId: "provider-a",
      mediaId: "provider-a:work-1",
      playbackItemId: "provider-a:item-1",
    });
    store.save({
      ...progress,
      url: "https://cdn.provider-a.example/other-route",
      providerId: "provider-a",
      mediaId: "provider-a:work-1",
      playbackItemId: "provider-a:item-1",
      time: 600,
      at: 200,
    });
    expect(store.read()).toHaveLength(1);
    expect(store.read()[0].time).toBe(600);
  });

  it("merges providers only when a canonical playback identity is supplied", () => {
    const { storage } = memoryStorage();
    const store = createProgressStore(storage);
    store.save({
      ...progress,
      providerId: "provider-a",
      mediaId: "provider-a:work-1",
      canonicalWorkId: "kitsu:42",
      playbackItemId: "provider-a:item-1",
      canonicalPlaybackItemId: "kitsu:42:episode:12",
    });
    store.save({
      ...progress,
      url: "https://provider-b.example/watch/12",
      providerId: "provider-b",
      mediaId: "provider-b:work-77",
      canonicalWorkId: "kitsu:42",
      playbackItemId: "provider-b:item-77",
      canonicalPlaybackItemId: "kitsu:42:episode:12",
      time: 500,
      at: 200,
    });
    expect(store.read()).toHaveLength(1);
    expect(store.read()[0].providerId).toBe("provider-b");
    expect(store.read()[0].time).toBe(500);
  });

  it("keeps different provider playback ids separate when no canonical item id exists", () => {
    const { storage } = memoryStorage();
    const store = createProgressStore(storage);
    store.save({
      ...progress,
      providerId: "provider-a",
      mediaId: "provider-a:work-1",
      canonicalWorkId: "kitsu:42",
      playbackItemId: "provider-a:item-1",
    });
    store.save({
      ...progress,
      url: "https://provider-b.example/watch/12",
      providerId: "provider-b",
      mediaId: "provider-b:work-77",
      canonicalWorkId: "kitsu:42",
      playbackItemId: "provider-b:item-77",
    });
    expect(store.read()).toHaveLength(2);
  });

  it("retains progress rows after the originating provider is no longer registered", () => {
    const { storage } = memoryStorage();
    const store = createProgressStore(storage);
    store.save({
      ...progress,
      providerId: "removed-provider",
      mediaId: "removed-provider:work-1",
      playbackItemId: "removed-provider:item-1",
    });
    expect(store.read()[0].providerId).toBe("removed-provider");
  });

  it("does not overwrite future or unrecognized envelopes", () => {
    for (const raw of [
      JSON.stringify({ version: 3, records: [{ preserved: true }] }),
      JSON.stringify({ records: [progress] }),
      JSON.stringify({ version: 2 }),
      JSON.stringify({ version: "2", records: [progress] }),
    ]) {
      const { storage, readRaw } = memoryStorage(raw);
      const store = createProgressStore(storage);
      expect(store.read()).toEqual([]);
      expect(() => store.save(progress)).toThrow(/read-only/);
      expect(readRaw()).toBe(raw);
      expect(storage.setItem).not.toHaveBeenCalled();
    }
  });
});

describe("rows corrupted by the episode-switch bug", () => {
  const identity = (number: number) => ({
    providerId: "anime3rb",
    mediaId: "anime3rb:one-piece",
    playbackItemId: "anime3rb:one-piece:episode:" + number,
  });
  const episodeUrl = (number: number) => "https://anime3rb.com/episode/one-piece/" + number;

  it("does not resume an episode from a row that carries another episode's URL", () => {
    const corrupted = { ...progress, url: episodeUrl(12), time: 600, ...identity(13) };
    const { storage } = memoryStorage(JSON.stringify({ version: PROGRESS_STORAGE_VERSION, records: [corrupted] }));
    const store = createProgressStore(storage);

    expect(store.find(episodeUrl(13), identity(13))).toBeUndefined();
    // The position belongs to the episode in the row's URL, so it moves there.
    expect(store.find(episodeUrl(12), identity(12))).toEqual(expect.objectContaining({
      url: episodeUrl(12),
      time: 600,
      playbackItemId: "anime3rb:one-piece:episode:12",
    }));
  });
});

describe("unreadable stored progress", () => {
  it("keeps a copy of damaged text before a new save starts a fresh store", () => {
    const { storage } = memoryStorage("{damaged");
    const written = new Map<string, string>();
    const keyed: ProgressStorage = {
      getItem: (key) => (key === "a3:progress" ? "{damaged" : written.get(key) ?? null),
      setItem: (key, value) => { written.set(key, value); },
    };
    void storage;
    const store = createProgressStore(keyed);
    expect(store.read()).toEqual([]);
    store.save(progress);
    const copies = [...written.entries()].filter(([key]) => key.startsWith("a3:progress:corrupt:"));
    expect(copies).toEqual([[expect.any(String), "{damaged"]]);
  });

  it("refuses to save over data it could neither read nor back up", () => {
    const keyed: ProgressStorage = {
      getItem: (key) => (key === "a3:progress" ? "{damaged" : null),
      setItem: () => { throw new Error("quota"); },
    };
    const store = createProgressStore(keyed);
    expect(store.read()).toEqual([]);
    expect(() => store.save(progress)).toThrow(/read-only/);
  });

  it("refuses to save when the stored value cannot be read at all", () => {
    const setItem = vi.fn();
    const store = createProgressStore({ getItem: () => { throw new Error("denied"); }, setItem });
    expect(store.read()).toEqual([]);
    expect(() => store.save(progress)).toThrow(/read-only/);
    expect(setItem).not.toHaveBeenCalled();
  });
});

describe("progress history size and full storage", () => {
  it("keeps only the most recent entries once the history passes the limit", () => {
    const full = Array.from({ length: MAX_PROGRESS_RECORDS }, (_, index) => ({
      ...progress,
      url: "https://anime3rb.com/episode/one-piece/" + (index + 1),
      at: index + 1,
    }));
    const { storage, readRaw } = memoryStorage(JSON.stringify({ version: PROGRESS_STORAGE_VERSION, records: full }));
    const store = createProgressStore(storage);
    store.save({ ...progress, url: "https://anime3rb.com/episode/one-piece/99999", at: 1_000_000 });
    const saved = JSON.parse(readRaw() ?? "{}").records as { at: number }[];
    expect(saved).toHaveLength(MAX_PROGRESS_RECORDS);
    expect(saved.some((entry) => entry.at === 1)).toBe(false);
    expect(saved.some((entry) => entry.at === 1_000_000)).toBe(true);
  });

  it("raises the storage-full notice when the device rejects a save", () => {
    const listener = vi.fn();
    window.addEventListener("a3:storage-full", listener);
    const store = createProgressStore({
      getItem: () => null,
      setItem: () => { throw new DOMException("full", "QuotaExceededError"); },
    });
    store.save(progress);
    window.removeEventListener("a3:storage-full", listener);
    expect(listener).toHaveBeenCalledOnce();
  });
});

it("keeps one copy of the same damaged text, however often the app starts", () => {
  const written = new Map<string, string>([["a3:progress", "{damaged"]]);
  const keyed: ProgressStorage = { getItem: (key) => written.get(key) ?? null, setItem: (key, value) => { written.set(key, value); } };
  for (let start = 0; start < 3; start += 1) createProgressStore(keyed).read();
  expect(written.size).toBe(2);
});

it("removes a list of episodes in one write", () => {
  const { storage } = memoryStorage(null);
  const store = createProgressStore(storage);
  for (const number of [1, 2, 3]) store.save({ ...progress, url: `https://anime3rb.com/episode/a/${number}`, playbackItemId: undefined });
  const write = vi.mocked(storage.setItem).mockClear();
  expect(store.remove(["https://anime3rb.com/episode/a/1", "https://anime3rb.com/episode/a/3"])).toBe(true);
  expect(write).toHaveBeenCalledTimes(1);
  expect(createProgressStore(storage).read().map((entry) => entry.url)).toEqual(["https://anime3rb.com/episode/a/2"]);
});

describe("history of a site that moved", () => {
  const episode = (host: string) => ({
    ...progress,
    url: `https://${host}/fringe-1/`,
    mediaUrl: `https://${host}/series/fringe/`,
    image: `https://${host}/wp-content/uploads/a.jpg`,
    providerId: "topcinema",
    mediaId: "topcinema:series:fringe",
    playbackItemId: "topcinema:series:fringe:season:1:episode:1",
  });
  const stored = (...records: object[]) =>
    memoryStorage(JSON.stringify({ version: PROGRESS_STORAGE_VERSION, records })).storage;

  it("is read with the current links", () => {
    const store = createProgressStore(stored(episode("topcineema.com")));
    expect(store.read()).toEqual([episode("topcineema.co")]);
    expect(store.find(episode("topcineema.co").url, episode("topcineema.co"))?.time).toBe(240);
    expect(store.find(episode("topcineema.com").url)?.time).toBe(240);
  });

  it("continues the same row instead of adding one", () => {
    const store = createProgressStore(stored(episode("topcineema.com")));
    store.save({ ...episode("topcineema.co"), time: 600, at: 200 });
    expect(store.read()).toEqual([{ ...episode("topcineema.co"), time: 600, at: 200 }]);
  });

  it("merges rows that were only named by their address", () => {
    const row = (host: string, at: number) => ({ ...progress, url: `https://${host}/film/`, at, playbackItemId: `item:https://${host}/film/` });
    const store = createProgressStore(stored(row("topcinema.guru", 1), row("topcineema.com", 2)));
    expect(store.read()).toEqual([expect.objectContaining({ url: "https://topcineema.co/film/", at: 2 })]);
  });

  it("is removed by either link", () => {
    for (const host of ["topcineema.com", "topcineema.co"]) {
      const store = createProgressStore(stored(episode("topcineema.com")));
      expect(store.remove([episode(host).url])).toBe(true);
      expect(store.read()).toEqual([]);
    }
  });
});
