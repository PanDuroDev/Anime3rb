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
    expect(getPreference("autoSkipOpening")).toBe(false);
    expect(getPreference("autoSkipEnding")).toBe(false);
  });

  it("persists all three preferences together in the versioned store", () => {
    setPreference("autoNext", true);
    setPreference("cinematicLight", false);
    setPreference("theme", "light");
    setPreference("autoSkipOpening", true);
    setPreference("autoSkipEnding", false);

    expect(readPreferences()).toEqual({
      cinematicLight: false,
      desktopHalo: true,
      autoNext: true,
      theme: "light",
      autoSkipOpening: true,
      autoSkipEnding: false,
      hideAdultContent: true,
      locale: DEFAULT_PREFERENCES.locale,
    });
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "null")).toEqual({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: false, desktopHalo: true, autoNext: true, theme: "light", autoSkipOpening: true, autoSkipEnding: false, hideAdultContent: true, locale: DEFAULT_PREFERENCES.locale },
    });
  });

  it("migrates the legacy Cinematic light value without enabling Auto Next", () => {
    localStorage.setItem(LEGACY_CINEMATIC_LIGHT_STORAGE_KEY, "off");

    expect(readPreferences()).toEqual({
      cinematicLight: false,
      desktopHalo: false,
      autoNext: false,
      theme: "dark",
      autoSkipOpening: false,
      autoSkipEnding: false,
      hideAdultContent: true,
      locale: DEFAULT_PREFERENCES.locale,
    });
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "null")).toEqual({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: false, desktopHalo: false, autoNext: false, theme: "dark", autoSkipOpening: false, autoSkipEnding: false, hideAdultContent: true, locale: DEFAULT_PREFERENCES.locale },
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
      desktopHalo: false,
      autoNext: false,
      theme: "dark",
      autoSkipOpening: false,
      autoSkipEnding: false,
      hideAdultContent: true,
      locale: DEFAULT_PREFERENCES.locale,
    });
  });

  it("preserves Auto Next records created before theme existed", () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: false, autoNext: true },
    }));

    expect(readPreferences()).toEqual({
      cinematicLight: false,
      desktopHalo: false,
      autoNext: true,
      theme: "dark",
      autoSkipOpening: false,
      autoSkipEnding: false,
      hideAdultContent: true,
      locale: DEFAULT_PREFERENCES.locale,
    });
  });

  it("preserves theme records created before Auto Next existed", () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: false, theme: "system" },
    }));

    expect(readPreferences()).toEqual({
      cinematicLight: false,
      desktopHalo: false,
      autoNext: false,
      theme: "system",
      autoSkipOpening: false,
      autoSkipEnding: false,
      hideAdultContent: true,
      locale: DEFAULT_PREFERENCES.locale,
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
      desktopHalo: false,
      autoNext: true,
      theme: "dark",
      autoSkipOpening: false,
      autoSkipEnding: false,
      hideAdultContent: true,
      locale: DEFAULT_PREFERENCES.locale,
    });

    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: "off", autoNext: "yes", theme: "light", autoSkipOpening: "yes", autoSkipEnding: null },
    }));
    expect(readPreferences()).toEqual({
      cinematicLight: true,
      desktopHalo: true,
      autoNext: false,
      theme: "light",
      autoSkipOpening: false,
      autoSkipEnding: false,
      hideAdultContent: true,
      locale: DEFAULT_PREFERENCES.locale,
    });
  });

  it("persists adult-content visibility and safely defaults older stores", () => {
    expect(getPreference("hideAdultContent")).toBe(true);
    setPreference("hideAdultContent", false);
    expect(readPreferences().hideAdultContent).toBe(false);

    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: { cinematicLight: false, theme: "dark" },
    }));
    expect(readPreferences().hideAdultContent).toBe(true);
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
    expect(() => setPreference("autoSkipOpening", true)).not.toThrow();
    expect(() => setPreference("autoSkipEnding", true)).not.toThrow();
  });
});
