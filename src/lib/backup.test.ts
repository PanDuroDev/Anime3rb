import { describe, expect, it } from "vitest";
import {
  BACKUP_MAX_BYTES,
  applyBackup,
  createBackup,
  mergeBackups,
  parseBackup,
  prepareBackupImport,
  summarizeBackup,
  type BackupData,
} from "./backup";
import { PREFERENCES_STORAGE_KEY } from "./preferences";
import { PERSONAL_LIBRARY_STORAGE_KEY } from "./personal-library";
import { PROGRESS_STORAGE_KEY } from "./api";
import { readBackupConsistentValue } from "./backup-transaction";
import { getAccountStorage } from "./accounts";

const data: BackupData = {
  preferences: {
    cinematicLight: true,
    desktopHalo: true,
    autoNext: true,
    youtubeAppControls: true,
    theme: "dark",
    autoSkipOpening: false,
    autoSkipEnding: true,
    hideAdultContent: true,
    locale: "en",
    sleepMode: false,
    sleepStartVolume: 1,
    sleepEpisodeLimit: 1,
  },
  trackPreferences: { anime3rb: { subtitle: "ar-vtt", audio: "ja" } },
  volume: 0.65,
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
    expect(parsed.profile).toEqual({ scope: "active-profile" });
    expect(parsed.preferences.theme).toBe("dark");
    expect(parsed.preferences.locale).toBe("en");
    expect(parsed.preferences).toEqual(data.preferences);
    expect(parsed.library).toEqual(data.library);
    expect(parsed.progress).toEqual(data.progress);
    expect(parsed.trackPreferences).toEqual(data.trackPreferences);
    expect(parsed.volume).toBe(data.volume);
  });

  it("rejects a file that is not a Kurogane backup", () => {
    expect(() => parseBackup("not json")).toThrow(/not a valid Kurogane backup/);
    expect(() => parseBackup(JSON.stringify({ format: "other" }))).toThrow(/not a Kurogane backup/);
  });

  it("exports provider-aware v3 profile-scoped identities without account credentials", () => {
    const file = createBackup(data);
    expect(file.version).toBe(3);
    expect(file.profile).toEqual({ scope: "active-profile" });
    expect(JSON.stringify(file)).not.toMatch(/password|passwordHash|salt|credential/i);
    expect(file.trackPreferences).toEqual(data.trackPreferences);
    expect(file.volume).toBe(data.volume);
    expect(file.library[0]).toMatchObject({
      providerId: "anime3rb",
      mediaId: "anime3rb:one-piece",
      sources: [{ providerId: "anime3rb", mediaId: "anime3rb:one-piece" }],
    });
    expect(file.progress[0]).toMatchObject({
      providerId: "anime3rb",
      mediaId: "anime3rb:one-piece",
      playbackItemId: "anime3rb:one-piece:episode:1",
    });
  });

  it("defaults the visibility preference when importing an older backup", () => {
    const file = createBackup(data);
    const { hideAdultContent: _hidden, ...olderPreferences } = file.preferences;
    const parsed = parseBackup(JSON.stringify({ ...file, preferences: olderPreferences }));
    expect(parsed.preferences.hideAdultContent).toBe(true);
    expect(parsed.trackPreferences).toEqual(data.trackPreferences);
    expect(parsed.volume).toBe(data.volume);
  });

  it("rejects malformed profile scope in current backups and accepts legacy scopes", () => {
    const file = createBackup(data);
    expect(() => parseBackup(JSON.stringify({ ...file, profile: { scope: "all-profiles" } }))).toThrow(/profile scope/);
    expect(parseBackup(JSON.stringify({ ...file, version: 2 })).profile).toEqual({ scope: "legacy" });
  });

  it("keeps current track and volume choices when merging a legacy backup", () => {
    const legacy = parseBackup(JSON.stringify({ ...createBackup(data), version: 2 }));
    const merged = mergeBackups(data, legacy);
    expect(merged.trackPreferences).toEqual(data.trackPreferences);
    expect(merged.volume).toBe(data.volume);
  });

  it("preserves newer profile fields when replacing with a legacy backup", () => {
    const legacy = parseBackup(JSON.stringify({ ...createBackup(data), version: 2 }));
    const prepared = prepareBackupImport(data, legacy, "replace");
    expect(prepared.trackPreferences).toEqual(data.trackPreferences);
    expect(prepared.volume).toBe(data.volume);
  });

  it("rejects a backup from a newer app version", () => {
    const file = createBackup(data);
    expect(() => parseBackup(JSON.stringify({ ...file, version: 4 }))).toThrow(/newer Kurogane version/);
  });

  it("imports v1 rows and upgrades their inferred provider identities", () => {
    const file = createBackup(data);
    const v1 = {
      ...file,
      version: 1,
      library: [{
        url: data.library[0].url, name: data.library[0].name, image: data.library[0].image,
        lists: data.library[0].lists, addedAt: data.library[0].addedAt, updatedAt: data.library[0].updatedAt,
      }],
      progress: [{
        url: "https://anime3rb.com/episode/one-piece/1", name: data.progress[0].name,
        anime: data.progress[0].anime, image: data.progress[0].image,
        time: data.progress[0].time, duration: data.progress[0].duration, at: data.progress[0].at,
      }],
    };
    const parsed = parseBackup(JSON.stringify(v1));
    expect(parsed.version).toBe(1);
    expect(parsed.trackPreferences).toEqual({});
    expect(parsed.volume).toBe(1);
    expect(parsed.importReport).toEqual({ skippedLibrary: 0, skippedProgress: 0, issues: [] });
    expect(parsed.library[0]).toMatchObject({ providerId: "anime3rb", mediaId: "anime3rb:one-piece" });
    expect(parsed.progress[0]).toMatchObject({
      providerId: "anime3rb", mediaId: "anime3rb:one-piece",
      playbackItemId: "anime3rb:one-piece:episode:unknown:1",
    });
  });

  it("rejects an oversized file before parsing it", () => {
    const huge = "x".repeat(BACKUP_MAX_BYTES + 1);
    expect(() => parseBackup(huge)).toThrow(/too large/);
  });

  it("skips corrupt rows and reports them while preserving valid provider-aware records", () => {
    const file = createBackup(data);
    const external = {
      ...data.library[0],
      url: "https://catalog.example.test/work/42",
      providerId: "catalog-b",
      mediaId: "catalog-b:42",
      canonicalWorkId: "kitsu:42",
      sources: [{
        providerId: "catalog-b", mediaId: "catalog-b:42", canonicalWorkId: "kitsu:42",
        url: "https://catalog.example.test/work/42",
      }],
      name: "Same display title from another provider",
    };
    const parsed = parseBackup(JSON.stringify({
      ...file,
      library: [...file.library, { name: "No URL" }, external],
      progress: [...file.progress, { url: "x" }, { ...file.progress[0], time: "invalid" }],
    }));
    expect(parsed.library).toHaveLength(2);
    expect(parsed.library[1]).toMatchObject({ providerId: "catalog-b", mediaId: "catalog-b:42", canonicalWorkId: "kitsu:42" });
    expect(parsed.progress).toEqual(data.progress);
    expect(parsed.importReport).toEqual({
      skippedLibrary: 1,
      skippedProgress: 2,
      issues: [
        { collection: "library", index: 1, reason: "The backup contains an invalid saved-title record." },
        { collection: "progress", index: 1, reason: "The backup contains an invalid watch-progress entry." },
        { collection: "progress", index: 2, reason: "The backup contains an invalid watch-progress entry." },
      ],
    });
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

  it("keeps this profile's settings when merging an older backup", () => {
    const current: BackupData = { ...data, preferences: { ...data.preferences, hideAdultContent: true } };
    const older = { ...data, preferences: { ...data.preferences, hideAdultContent: false } };
    expect(mergeBackups(current, older).preferences.hideAdultContent).toBe(true);
  });

  it("does not merge different providers by a matching display title", () => {
    const external = {
      ...data.library[0],
      url: "https://provider-b.example/work/one-piece",
      providerId: "provider-b",
      mediaId: "provider-b:one-piece",
      sources: [{ providerId: "provider-b", mediaId: "provider-b:one-piece", url: "https://provider-b.example/work/one-piece" }],
    };
    const merged = mergeBackups(
      { ...data, library: [data.library[0]], progress: [] },
      { ...data, library: [external], progress: [] },
    );
    expect(merged.library).toHaveLength(2);
    expect(merged.library.map((item) => item.providerId).sort()).toEqual(["anime3rb", "provider-b"]);
  });

  it("merges duplicate ties deterministically regardless of input order", () => {
    const left = { ...data.library[0], name: "A title", lists: ["favorites"] as Array<"favorites" | "watchlist">, updatedAt: 50 };
    const right = { ...data.library[0], name: "Z title", image: "https://example.test/z.jpg", lists: ["watchlist"] as Array<"favorites" | "watchlist">, updatedAt: 50 };
    const progressLeft = { ...data.progress[0], name: "A episode", time: 500, at: 60 };
    const progressRight = { ...data.progress[0], name: "Z episode", time: 500, at: 60 };
    const merged = mergeBackups(
      { ...data, library: [left], progress: [progressLeft] },
      { ...data, library: [right], progress: [progressRight] },
    );
    const reversed = mergeBackups(
      { ...data, library: [right], progress: [progressRight] },
      { ...data, library: [left], progress: [progressLeft] },
    );
    expect(reversed).toEqual(merged);
    expect(merged.library[0].lists).toEqual(["favorites", "watchlist"]);
  });

  it("adds titles that only exist in the backup", () => {
    const merged = mergeBackups(
      { ...data, library: [], progress: [] },
      data,
    );
    expect(summarizeBackup(merged)).toEqual({ favorites: 1, watchlist: 1, progress: 1, songs: 0 });
  });

  it("carries liked songs and pinned texts, joins them, and leaves them alone when an older backup has none", () => {
    const liked = (id: string, savedAt: number) => ({
      savedAt, item: { kind: "station", station: { id, name: id, url: "https://example.com/" + id } },
    }) as NonNullable<BackupData["likedMusic"]>[number];
    const full = { ...data, likedMusic: [liked("a", 1)], pinnedTexts: ["one"] };
    const parsed = parseBackup(JSON.stringify(createBackup(full)));
    expect(parsed).toMatchObject({ likedMusic: full.likedMusic, pinnedTexts: ["one"] });
    const merged = mergeBackups({ ...data, likedMusic: [liked("b", 2), liked("a", 1)], pinnedTexts: ["two", "one"] }, parsed);
    expect(merged.likedMusic?.map(({ savedAt }) => savedAt)).toEqual([2, 1]);
    expect(merged.pinnedTexts).toEqual(["two", "one"]);

    const { likedMusic: _liked, pinnedTexts: _pinned, ...older } = createBackup(data);
    const storage = getAccountStorage();
    storage.setItem("music-liked", "[1]");
    applyBackup(prepareBackupImport(full, parseBackup(JSON.stringify(older)), "replace"), storage);
    expect(storage.getItem("music-liked")).toBe("[1]");
  });
});

describe("applyBackup", () => {
  it("keeps the old logical snapshot visible while an import has not committed", () => {
    const storage = memoryStorage();
    const journal = {
      format: "anime3rb-backup-transaction", version: 1, phase: "prepared",
      before: {
        [PREFERENCES_STORAGE_KEY]: "old-prefs",
        [PERSONAL_LIBRARY_STORAGE_KEY]: "old-library",
        [PROGRESS_STORAGE_KEY]: "old-progress",
      },
      after: {
        [PREFERENCES_STORAGE_KEY]: "new-prefs",
        [PERSONAL_LIBRARY_STORAGE_KEY]: "new-library",
        [PROGRESS_STORAGE_KEY]: "new-progress",
      },
    };
    storage.setItem("a3:backup-transaction", JSON.stringify(journal));
    storage.setItem(PREFERENCES_STORAGE_KEY, "new-prefs");
    expect(readBackupConsistentValue(storage, PREFERENCES_STORAGE_KEY)).toBe("old-prefs");
    expect(readBackupConsistentValue(storage, PERSONAL_LIBRARY_STORAGE_KEY)).toBe("old-library");
    expect(readBackupConsistentValue(storage, PROGRESS_STORAGE_KEY)).toBe("old-progress");
  });

  it("exposes the complete new snapshot after the atomic commit marker", () => {
    const storage = memoryStorage();
    storage.setItem(PREFERENCES_STORAGE_KEY, "new-prefs");
    storage.setItem(PERSONAL_LIBRARY_STORAGE_KEY, "new-library");
    storage.setItem(PROGRESS_STORAGE_KEY, "new-progress");
    storage.setItem("a3:backup-transaction", JSON.stringify({
      format: "anime3rb-backup-transaction", version: 1, phase: "committed",
      before: {},
    }));
    expect(readBackupConsistentValue(storage, PREFERENCES_STORAGE_KEY)).toBe("new-prefs");
    expect(readBackupConsistentValue(storage, PERSONAL_LIBRARY_STORAGE_KEY)).toBe("new-library");
    expect(readBackupConsistentValue(storage, PROGRESS_STORAGE_KEY)).toBe("new-progress");
  });

  it("replaces the stored data with versioned envelopes", () => {
    const storage = memoryStorage();
    applyBackup(data, storage);

    expect(JSON.parse(storage.getItem(PREFERENCES_STORAGE_KEY) ?? "{}")).toEqual({
      schemaVersion: 2,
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
    expect(JSON.parse(storage.getItem("a3:track-preferences") ?? "{}")).toEqual(data.trackPreferences);
    expect(storage.getItem("a3:volume")).toBe(String(data.volume));
  });


  it("imports only profile data into the active namespace and never restores credentials", () => {
    localStorage.clear();
    const storage = getAccountStorage();
    const backup = createBackup(data);
    applyBackup(parseBackup(JSON.stringify({
      ...backup,
      credentials: { passwordHash: "must-not-be-imported", salt: "also-secret" },
      accounts: [{ email: "deleted@example.com", password: "never-import" }],
    })), storage);

    expect(storage.getItem(PREFERENCES_STORAGE_KEY)).not.toBeNull();
    expect(storage.getItem(PERSONAL_LIBRARY_STORAGE_KEY)).not.toBeNull();
    expect(storage.getItem(PROGRESS_STORAGE_KEY)).not.toBeNull();
    expect(storage.getItem("a3:track-preferences")).not.toBeNull();
    expect(storage.getItem("a3:volume")).toBe(String(data.volume));
    expect(localStorage.getItem(PREFERENCES_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(PERSONAL_LIBRARY_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(PROGRESS_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem("a3:track-preferences")).toBeNull();
    expect(localStorage.getItem("a3:volume")).toBeNull();
    expect(localStorage.getItem("a3:account:guest:backup-transaction")).toBeNull();
    expect(localStorage.getItem("a3:accounts")).not.toContain("must-not-be-imported");
    expect(localStorage.getItem("a3:accounts")).not.toContain("never-import");
  });

  it("restores the previous data when a write fails", () => {
    const storage = memoryStorage();
    storage.setItem(PREFERENCES_STORAGE_KEY, "old-preferences");
    storage.setItem(PERSONAL_LIBRARY_STORAGE_KEY, "old-library");
    storage.setItem(PROGRESS_STORAGE_KEY, "old-progress");

    const failing = {
      ...storage,
      setItem: (key: string, value: string) => {
        if (key === PERSONAL_LIBRARY_STORAGE_KEY && value !== "old-library") throw new Error("disk full");
        storage.setItem(key, value);
      },
    };

    expect(() => applyBackup(data, failing)).toThrow(/disk full/);
    expect(storage.getItem(PREFERENCES_STORAGE_KEY)).toBe("old-preferences");
    expect(storage.getItem(PERSONAL_LIBRARY_STORAGE_KEY)).toBe("old-library");
    expect(storage.getItem(PROGRESS_STORAGE_KEY)).toBe("old-progress");
    expect(storage.getItem("a3:backup-transaction")).toBeNull();
  });

  it("leaves a prepared journal when rollback itself fails so readers still see the old snapshot", () => {
    const storage = memoryStorage();
    storage.setItem(PREFERENCES_STORAGE_KEY, "old-preferences");
    storage.setItem(PERSONAL_LIBRARY_STORAGE_KEY, "old-library");
    storage.setItem(PROGRESS_STORAGE_KEY, "old-progress");
    const failing = {
      ...storage,
      setItem: (key: string, value: string) => {
        if (key === PERSONAL_LIBRARY_STORAGE_KEY) throw new Error("storage unavailable");
        storage.setItem(key, value);
      },
    };
    expect(() => applyBackup(data, failing)).toThrow(/rollback could not be completed/);
    expect(readBackupConsistentValue(storage, PREFERENCES_STORAGE_KEY)).toBe("old-preferences");
    expect(readBackupConsistentValue(storage, PERSONAL_LIBRARY_STORAGE_KEY)).toBe("old-library");
    expect(readBackupConsistentValue(storage, PROGRESS_STORAGE_KEY)).toBe("old-progress");
    expect(storage.getItem("a3:backup-transaction")).not.toBeNull();
  });
});
