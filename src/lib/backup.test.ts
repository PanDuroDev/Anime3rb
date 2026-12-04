import { describe, expect, it } from "vitest";
import {
  BACKUP_MAX_BYTES,
  applyBackup,
  createBackup,
  mergeBackups,
  parseBackup,
  summarizeBackup,
  type BackupData,
} from "./backup";
import { PREFERENCES_STORAGE_KEY } from "./preferences";
import { PERSONAL_LIBRARY_STORAGE_KEY } from "./personal-library";
import { PROGRESS_STORAGE_KEY } from "./api";

const data: BackupData = {
  preferences: {
    cinematicLight: true,
    desktopHalo: true,
    autoNext: true,
    theme: "dark",
    autoSkipOpening: false,
    autoSkipEnding: true,
  locale: "en",
  },
  library: [
    {
      url: "https://anime3rb.com/titles/one-piece",
      providerId: "anime3rb",
      mediaId: "anime3rb:one-piece",
      sources: [{
        providerId: "anime3rb",
        mediaId: "anime3rb:one-piece",
        url: "https://anime3rb.com/titles/one-piece",
      }],
      name: "One Piece",
      image: "https://example.test/one-piece.jpg",
      lists: ["favorites", "watchlist"],
      addedAt: 10,
      updatedAt: 20,
    },
  ],
  progress: [
    {
      url: "https://anime3rb.com/titles/one-piece/episode-1",
      providerId: "anime3rb",
      mediaId: "anime3rb:one-piece",
      playbackItemId: "anime3rb:one-piece:episode:1",
      mediaUrl: "https://anime3rb.com/titles/one-piece",
      name: "Episode 1",
      anime: "One Piece",
      image: "https://example.test/one-piece.jpg",
      time: 120,
      duration: 1440,
      at: 30,
    },
  ],
};

function memoryStorage() {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
}

describe("parseBackup", () => {
  it("round-trips an exported backup", () => {
    const file = createBackup(data, Date.UTC(2026, 0, 1));
    const parsed = parseBackup(JSON.stringify(file));

    expect(parsed.exportedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(parsed.preferences).toEqual(data.preferences);
    expect(parsed.library).toEqual(data.library);
    expect(parsed.progress).toEqual(data.progress);
  });

  it("rejects a file that is not an Anime3rb backup", () => {
    expect(() => parseBackup("not json")).toThrow(/not a valid Anime3rb backup/);
    expect(() => parseBackup(JSON.stringify({ format: "other" }))).toThrow(/not an Anime3rb backup/);
  });

  it("rejects a backup from a newer app version", () => {
    const file = createBackup(data);
    expect(() => parseBackup(JSON.stringify({ ...file, version: 2 }))).toThrow(/newer Anime3rb version/);
  });

  it("rejects an oversized file before parsing it", () => {
    const huge = "x".repeat(BACKUP_MAX_BYTES + 1);
    expect(() => parseBackup(huge)).toThrow(/too large/);
  });

  it("rejects a malformed library or progress entry", () => {
    const file = createBackup(data);
    expect(() =>
      parseBackup(JSON.stringify({ ...file, library: [{ name: "No URL" }] })),
    ).toThrow(/invalid saved-title record/);
    expect(() =>
      parseBackup(JSON.stringify({ ...file, progress: [{ url: "x" }] })),
    ).toThrow(/invalid watch-progress entry/);
  });
});

describe("mergeBackups", () => {
  it("unions saved titles and keeps the furthest watch position", () => {
    const current: BackupData = {
      ...data,
      library: [{ ...data.library[0], lists: ["favorites"], updatedAt: 5 }],
      progress: [{ ...data.progress[0], time: 900, at: 99 }],
    };
    const merged = mergeBackups(current, data);

    expect(merged.library).toHaveLength(1);
    expect(merged.library[0].lists).toEqual(["favorites", "watchlist"]);
    expect(merged.progress[0].time).toBe(900);
    expect(merged.progress[0].at).toBe(99);
    expect(merged.preferences).toEqual(data.preferences);
  });

  it("adds titles that only exist in the backup", () => {
    const merged = mergeBackups(
      { ...data, library: [], progress: [] },
      data,
    );
    expect(summarizeBackup(merged)).toEqual({ favorites: 1, watchlist: 1, progress: 1 });
  });
});

describe("applyBackup", () => {
  it("replaces the stored data with versioned envelopes", () => {
    const storage = memoryStorage();
    applyBackup(data, storage);

    expect(JSON.parse(storage.getItem(PREFERENCES_STORAGE_KEY) ?? "{}")).toEqual({
      schemaVersion: 1,
      preferences: data.preferences,
    });
    expect(JSON.parse(storage.getItem(PERSONAL_LIBRARY_STORAGE_KEY) ?? "{}")).toEqual({
      version: 2,
      records: data.library,
    });
    expect(JSON.parse(storage.getItem(PROGRESS_STORAGE_KEY) ?? "{}")).toEqual({
      version: 2,
      records: data.progress,
    });
  });

  it("restores the previous data when a write fails", () => {
    const storage = memoryStorage();
    storage.setItem(PREFERENCES_STORAGE_KEY, "old-preferences");
    storage.setItem(PERSONAL_LIBRARY_STORAGE_KEY, "old-library");
    storage.setItem(PROGRESS_STORAGE_KEY, "old-progress");

    const failing = {
      ...storage,
      setItem: (key: string, value: string) => {
        if (key === PERSONAL_LIBRARY_STORAGE_KEY) throw new Error("disk full");
        storage.setItem(key, value);
      },
    };

    expect(() => applyBackup(data, failing)).toThrow(/disk full/);
    expect(storage.getItem(PREFERENCES_STORAGE_KEY)).toBe("old-preferences");
    expect(storage.getItem(PERSONAL_LIBRARY_STORAGE_KEY)).toBe("old-library");
    expect(storage.getItem(PROGRESS_STORAGE_KEY)).toBe("old-progress");
  });
});
