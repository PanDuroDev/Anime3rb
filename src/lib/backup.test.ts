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

  it("imports valid records and reports corrupt records instead of aborting", () => {
    const file = createBackup(data);
    const parsed = parseBackup(JSON.stringify({
      ...file,
      library: [...file.library, { ...file.library[0], url: "https://other.example/titles/nope" }],
      progress: [...file.progress, {
        url: "https://anime3rb.com/titles/one-piece/episode-2",
        name: "Broken episode",
        anime: "One Piece",
        image: "",
        time: "not-a-number",
        duration: 100,
        at: 40,
      }],
    }));

    expect(parsed.library).toEqual(data.library);
    expect(parsed.progress).toEqual(data.progress);
    expect(parsed.importReport).toEqual({
      skippedLibrary: 1,
      skippedProgress: 1,
      issues: [
        {
          collection: "library",
          index: 1,
          reason: "The backup contains an invalid saved-title record.",
        },
        {
          collection: "progress",
          index: 1,
          reason: "The backup contains an invalid watch-progress entry.",
        },
      ],
    });
  });

  it("continues to import the existing v1 schema without dropping valid data", () => {
    const file = { ...createBackup(data), version: 1 };
    const parsed = parseBackup(JSON.stringify(file));

    expect(parsed.version).toBe(1);
    expect(parsed.library).toEqual(data.library);
    expect(parsed.progress).toEqual(data.progress);
    expect(parsed.importReport.skippedLibrary).toBe(0);
    expect(parsed.importReport.skippedProgress).toBe(0);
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

  it("resolves equal-timestamp duplicates deterministically regardless of input order", () => {
    const libraryA = {
      ...data.library[0],
      name: "A title",
      image: "",
      lists: ["favorites"] as Array<"favorites" | "watchlist">,
      addedAt: 20,
      updatedAt: 50,
    };
    const libraryB = {
      ...data.library[0],
      name: "Z title",
      image: "https://example.test/z-title.jpg",
      lists: ["watchlist"] as Array<"favorites" | "watchlist">,
      addedAt: 10,
      updatedAt: 50,
    };
    const progressA = { ...data.progress[0], name: "A episode", time: 500, at: 60 };
    const progressB = { ...data.progress[0], name: "Z episode", time: 500, at: 60 };
    const first = mergeBackups(
      { preferences: data.preferences, library: [libraryA], progress: [progressA] },
      { preferences: data.preferences, library: [libraryB], progress: [progressB] },
    );
    const reversed = mergeBackups(
      { preferences: data.preferences, library: [libraryB], progress: [progressB] },
      { preferences: data.preferences, library: [libraryA], progress: [progressA] },
    );

    expect(reversed).toEqual(first);
    expect(first.library[0].lists).toEqual(["favorites", "watchlist"]);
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
      version: 1,
      records: data.library,
    });
    expect(JSON.parse(storage.getItem(PROGRESS_STORAGE_KEY) ?? "[]")).toEqual(data.progress);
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

  it("reports when a failed write also prevents rollback", () => {
    const storage = memoryStorage();
    storage.setItem(PREFERENCES_STORAGE_KEY, "old-preferences");
    storage.setItem(PERSONAL_LIBRARY_STORAGE_KEY, "old-library");
    storage.setItem(PROGRESS_STORAGE_KEY, "old-progress");

    const failing = {
      ...storage,
      setItem: (key: string, value: string) => {
        if (key === PERSONAL_LIBRARY_STORAGE_KEY) throw new Error("disk full");
        if (key === PREFERENCES_STORAGE_KEY && value === "old-preferences") {
          throw new Error("restore failed");
        }
        storage.setItem(key, value);
      },
    };

    expect(() => applyBackup(data, failing)).toThrow(/rollback was incomplete/);
  });
});
