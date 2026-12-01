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

  it("uses safe defaults while keeping Auto Next opt-in and the theme dark", () => {
    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
    expect(getPreference("cinematicLight")).toBe(true);
    expect(getPreference("autoNext")).toBe(false);
    expect(getPreference("theme")).toBe("dark");
  });

  it("persists all three preferences together in the versioned store", () => {
    setPreference("autoNext", true);
    setPreference("cinematicLight", false);
    setPreference("theme", "light");

    expect(readPreferences()).toEqual({
      cinematicLight: false,
      autoNext: true,
      theme: "light",
    });
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "null")).toEqual({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: false, autoNext: true, theme: "light" },
    });
  });

  it("migrates the legacy Cinematic light value without enabling Auto Next", () => {
    localStorage.setItem(LEGACY_CINEMATIC_LIGHT_STORAGE_KEY, "off");

    expect(readPreferences()).toEqual({
      cinematicLight: false,
      autoNext: false,
      theme: "dark",
    });
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "null")).toEqual({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: false, autoNext: false, theme: "dark" },
    });
    expect(localStorage.getItem(LEGACY_CINEMATIC_LIGHT_STORAGE_KEY)).toBe("off");
  });

  it("preserves version-1 preferences created before Auto Next and theme existed", () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: false },
    }));

    expect(readPreferences()).toEqual({
      cinematicLight: false,
      autoNext: false,
      theme: "dark",
    });
  });

  it("preserves Auto Next records created before theme existed", () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: false, autoNext: true },
    }));

    expect(readPreferences()).toEqual({
      cinematicLight: false,
      autoNext: true,
      theme: "dark",
    });
  });

  it("preserves theme records created before Auto Next existed", () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: false, theme: "system" },
    }));

    expect(readPreferences()).toEqual({
      cinematicLight: false,
      autoNext: false,
      theme: "system",
    });
  });

  it("defaults only malformed fields and rejects malformed envelopes", () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, "{not-json");
    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);

    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: 999,
      preferences: { cinematicLight: false, autoNext: true, theme: "light" },
    }));
    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);

    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: false, autoNext: true, theme: "sepia" },
    }));
    expect(readPreferences()).toEqual({
      cinematicLight: false,
      autoNext: true,
      theme: "dark",
    });

    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: "off", autoNext: "yes", theme: "light" },
    }));
    expect(readPreferences()).toEqual({
      cinematicLight: true,
      autoNext: false,
      theme: "light",
    });
  });

  it("does not throw when browser storage is unavailable", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });

    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
    expect(() => setPreference("cinematicLight", false)).not.toThrow();
    expect(() => setPreference("autoNext", true)).not.toThrow();
    expect(() => setPreference("theme", "system")).not.toThrow();
  });
});
