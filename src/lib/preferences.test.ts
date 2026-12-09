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
import { getAccountStorage } from "./accounts";

describe("local preferences", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("uses safe defaults including future per-profile sleep fields", () => {
    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
    expect(getPreference("cinematicLight")).toBe(true);
    expect(getPreference("autoNext")).toBe(false);
    expect(getPreference("theme")).toBe("dark");
    expect(getPreference("sleepMode")).toBe(false);
    expect(getPreference("sleepStartVolume")).toBe(1);
    expect(getPreference("sleepEpisodeLimit")).toBe(1);
  });

  it("keeps playback preferences inside the active profile and theme/locale device-wide", () => {
    setPreference("autoNext", true);
    setPreference("cinematicLight", false);
    setPreference("autoSkipOpening", true);
    setPreference("autoSkipEnding", false);
    setPreference("hideAdultContent", false);
    setPreference("theme", "light");
    setPreference("locale", "ar");

    expect(readPreferences()).toEqual({
      ...DEFAULT_PREFERENCES,
      cinematicLight: false,
      autoNext: true,
      autoSkipOpening: true,
      autoSkipEnding: false,
      hideAdultContent: false,
      theme: "light",
      locale: "ar",
    });
    expect(JSON.parse(getAccountStorage().getItem(PREFERENCES_STORAGE_KEY) ?? "null")).toEqual({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: {
        ...DEFAULT_PREFERENCES,
        cinematicLight: false,
        autoNext: true,
        autoSkipOpening: true,
        autoSkipEnding: false,
        hideAdultContent: false,
      },
    });
    expect(JSON.parse(localStorage.getItem("a3:device:preferences") ?? "null")).toEqual({
      theme: "light",
      locale: "ar",
    });
    expect(localStorage.getItem(PREFERENCES_STORAGE_KEY)).toBeNull();
  });

  it("migrates legacy Cinematic light into the guest namespace without deleting the source key", () => {
    localStorage.setItem(LEGACY_CINEMATIC_LIGHT_STORAGE_KEY, "off");

    expect(readPreferences()).toMatchObject({
      cinematicLight: false,
      desktopHalo: false,
      autoNext: false,
      theme: "dark",
    });
    expect(getAccountStorage().getItem(LEGACY_CINEMATIC_LIGHT_STORAGE_KEY)).toBe("off");
    expect(localStorage.getItem(LEGACY_CINEMATIC_LIGHT_STORAGE_KEY)).toBe("off");
  });

  it("migrates legacy version-1 playback preferences without losing their values", () => {
    const legacy = JSON.stringify({
      schemaVersion: 1,
      preferences: { cinematicLight: false, autoNext: true, theme: "system" },
    });
    localStorage.setItem(PREFERENCES_STORAGE_KEY, legacy);

    expect(readPreferences()).toMatchObject({
      cinematicLight: false,
      desktopHalo: false,
      autoNext: true,
      theme: "system",
      autoSkipOpening: false,
      autoSkipEnding: false,
    });
    expect(getAccountStorage().getItem(PREFERENCES_STORAGE_KEY)).toBe(legacy);
    expect(localStorage.getItem(PREFERENCES_STORAGE_KEY)).toBe(legacy);
  });

  it("defaults malformed fields and rejects unsupported envelopes", () => {
    const storage = getAccountStorage();
    storage.setItem(PREFERENCES_STORAGE_KEY, "{not-json");
    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);

    storage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: 999,
      preferences: { cinematicLight: false, autoNext: true, theme: "light" },
    }));
    expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);

    storage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
      schemaVersion: PREFERENCES_SCHEMA_VERSION,
      preferences: {
        cinematicLight: "off",
        autoNext: "yes",
        theme: "sepia",
        autoSkipOpening: "yes",
        autoSkipEnding: null,
        sleepMode: "yes",
        sleepStartVolume: 2,
        sleepEpisodeLimit: -1,
      },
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
    expect(() => setPreference("cinematicLight", false)).not.toThrow();
    expect(() => setPreference("autoNext", true)).not.toThrow();
    expect(() => setPreference("theme", "system")).not.toThrow();
    expect(() => setPreference("autoSkipOpening", true)).not.toThrow();
    expect(() => setPreference("autoSkipEnding", true)).not.toThrow();
  });
});
