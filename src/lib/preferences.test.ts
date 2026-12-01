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
  beforeEach(() => localStorage.clear());

  it("uses typed defaults when no preferences have been saved", () => {
    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
    expect(getPreference("cinematicLight")).toBe(true);
  });

  it("persists changes in a versioned envelope", () => {
    setPreference("cinematicLight", false);
    expect(getPreference("cinematicLight")).toBe(false);
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "null")).toEqual({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: false },
    });
  });

  it("migrates the existing Cinematic light value without changing it", () => {
    localStorage.setItem(LEGACY_CINEMATIC_LIGHT_STORAGE_KEY, "off");
    expect(getPreference("cinematicLight")).toBe(false);
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "null")).toEqual({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: false },
    });
    expect(localStorage.getItem(LEGACY_CINEMATIC_LIGHT_STORAGE_KEY)).toBe("off");
  });

  it("falls back safely for malformed data and unknown schema versions", () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, "{not-json");
    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: 999,
      preferences: { cinematicLight: false },
    }));
    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: "off" },
    }));
    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
  });

  it("does not throw when browser storage is unavailable", () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
    expect(() => setPreference("cinematicLight", false)).not.toThrow();
    getItem.mockRestore();
    setItem.mockRestore();
  });
});
