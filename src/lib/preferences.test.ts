import { beforeEach, expect, it, vi } from "vitest";
import {
  DEFAULT_PREFERENCES,
  LEGACY_CINEMATIC_LIGHT_STORAGE_KEY,
  PREFERENCES_SCHEMA_VERSION,
  PREFERENCES_STORAGE_KEY,
  getPreference,
  readPreferences,
  setPreference,
} from "./preferences";

beforeEach(() => {
  localStorage.clear();
});

it("uses safe defaults and keeps Auto Next opt-in", () => {
  expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
  expect(getPreference("autoNext")).toBe(false);
  expect(getPreference("cinematicLight")).toBe(true);
});

it("persists typed preferences together in the versioned store", () => {
  setPreference("autoNext", true);
  setPreference("cinematicLight", false);

  expect(readPreferences()).toEqual({
    cinematicLight: false,
    autoNext: true,
  });
  expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) || "null")).toEqual({
    schemaVersion: PREFERENCES_SCHEMA_VERSION,
    preferences: { cinematicLight: false, autoNext: true },
  });
});

it("falls back safely for malformed or unsupported stored values", () => {
  localStorage.setItem(PREFERENCES_STORAGE_KEY, "{invalid");
  expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);

  localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
    schemaVersion: 999,
    preferences: { cinematicLight: false, autoNext: true },
  }));
  expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);

  localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({
    schemaVersion: PREFERENCES_SCHEMA_VERSION,
    preferences: { cinematicLight: "yes", autoNext: "yes" },
  }));
  expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
});

it("migrates the previous Cinematic light value without enabling Auto Next", () => {
  localStorage.setItem(LEGACY_CINEMATIC_LIGHT_STORAGE_KEY, "off");

  expect(readPreferences()).toEqual({
    cinematicLight: false,
    autoNext: false,
  });
  expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) || "null")).toEqual({
    schemaVersion: PREFERENCES_SCHEMA_VERSION,
    preferences: { cinematicLight: false, autoNext: false },
  });
});

it("falls back safely when storage cannot be read or written", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("Storage unavailable");
  });
  expect(readPreferences()).toEqual(DEFAULT_PREFERENCES);
});

it("does not throw when storage is read-only", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Storage unavailable");
  });
  expect(() => setPreference("autoNext", true)).not.toThrow();
});
