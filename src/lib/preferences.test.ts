import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PREFERENCES,
  LEGACY_CINEMATIC_LIGHT_STORAGE_KEY,
  PREFERENCES_SCHEMA_VERSION,
  PREFERENCES_STORAGE_KEY,
  getPreference,
  readPreferences,
  setPreference,
} from "./preferences";

describe("local preferences", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("uses safe defaults and keeps Auto Next opt-in", () => {
    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
    expect(getPreference("cinematicLight")).toBe(true);
    expect(getPreference("autoNext")).toBe(false);
    expect(getPreference("autoSkipOpening")).toBe(false);
    expect(getPreference("autoSkipEnding")).toBe(false);
  });

  it("persists playback preferences together in the versioned store", () => {
    setPreference("autoNext", true);
    setPreference("autoSkipOpening", true);
    setPreference("autoSkipEnding", false);
    setPreference("cinematicLight", false);

    expect(readPreferences()).toEqual({
      cinematicLight: false,
      autoNext: true,
      autoSkipOpening: true,
      autoSkipEnding: false,
    });
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "null")).toEqual({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: false, autoNext: true, autoSkipOpening: true, autoSkipEnding: false },
    });
  });

  it("migrates the legacy Cinematic light value without enabling Auto Next", () => {
    localStorage.setItem(LEGACY_CINEMATIC_LIGHT_STORAGE_KEY, "off");

    expect(readPreferences()).toEqual({
      cinematicLight: false,
      autoNext: false,
      autoSkipOpening: false,
      autoSkipEnding: false,
    });
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "null")).toEqual({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: false, autoNext: false, autoSkipOpening: false, autoSkipEnding: false },
    });
    expect(localStorage.getItem(LEGACY_CINEMATIC_LIGHT_STORAGE_KEY)).toBe("off");
  });

  it("preserves existing version-1 preferences created before Auto Next was added", () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: false },
    }));

    expect(readPreferences()).toEqual({
      cinematicLight: false,
      autoNext: false,
      autoSkipOpening: false,
      autoSkipEnding: false,
    });
  });

  it("falls back safely for malformed data and unsupported schema versions", () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, "{not-json");
    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);

    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: 999,
      preferences: { cinematicLight: false, autoNext: true },
    }));
    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);

    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: "off", autoNext: "yes" },
    }));
    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
  });

  it("does not throw when browser storage is unavailable", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });

    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
    expect(() => setPreference("autoNext", true)).not.toThrow();
  });
});
