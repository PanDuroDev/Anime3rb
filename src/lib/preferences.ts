import { reportStorageWriteFailure } from "./storage-warning.ts";
import { readBackupConsistentValue } from "./backup-transaction.ts";
import { getAccountStorage } from "./accounts.ts";
import { isRecord } from "./values.ts";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";
/** The interface is English-only; older saved "ar" values fall back to "en". */
export type Locale = "en";
export const SUPPORTED_LOCALES: readonly Locale[] = Object.freeze(["en"]);

export interface AppPreferences {
  cinematicLight: boolean;
  desktopHalo: boolean;
  autoNext: boolean;
  youtubeAppControls: boolean;
  theme: ThemePreference;
  autoSkipOpening: boolean;
  autoSkipEnding: boolean;
  hideAdultContent: boolean;
  locale: Locale;
  /** Reserved profile fields for the future sleep-mode feature. */
  sleepMode: boolean;
  sleepStartVolume: number;
  sleepEpisodeLimit: number;
}
export type PreferenceKey = keyof AppPreferences;
export const PREFERENCES_STORAGE_KEY = "a3:preferences";
export const LEGACY_CINEMATIC_LIGHT_STORAGE_KEY = "a3:cinematic-light";
export const DEVICE_PREFERENCES_STORAGE_KEY = "a3:device:preferences";
export const PREFERENCES_SCHEMA_VERSION = 2;

type DevicePreferences = { theme: ThemePreference; locale: Locale };
export const DEFAULT_PREFERENCES: Readonly<AppPreferences> = Object.freeze({
  cinematicLight: true,
  // The desktop halo decodes a second copy of the video in its own window, so
  // it is something to turn on, not a default.
  desktopHalo: false,
  autoNext: false,
  youtubeAppControls: false,
  theme: "dark",
  autoSkipOpening: false,
  autoSkipEnding: false,
  hideAdultContent: true,
  locale: "en",
  sleepMode: false,
  sleepStartVolume: 1,
  sleepEpisodeLimit: 1,
});
interface StoredPreferencesV2 {
  schemaVersion: number;
  preferences: AppPreferences;
}

function isLocale(value: unknown): value is Locale { return value === "en"; }
function isTheme(value: unknown): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}
/** Keeps the valid answers of stored or imported preferences, and the default for the rest. */
export function cleanPreferences(value: Record<string, unknown>): AppPreferences {
  const on = (key: PreferenceKey) =>
    (typeof value[key] === "boolean" ? value[key] : DEFAULT_PREFERENCES[key]) as boolean;
  const within = (key: PreferenceKey, least: number, most: number, whole: boolean) => {
    const number = value[key];
    return (typeof number === "number" && number >= least && number <= most && (!whole || Number.isSafeInteger(number))
      ? number : DEFAULT_PREFERENCES[key]) as number;
  };
  return {
    cinematicLight: on("cinematicLight"),
    desktopHalo: on("desktopHalo"),
    autoNext: on("autoNext"),
    youtubeAppControls: on("youtubeAppControls"),
    theme: isTheme(value.theme) ? value.theme : DEFAULT_PREFERENCES.theme,
    autoSkipOpening: on("autoSkipOpening"),
    autoSkipEnding: on("autoSkipEnding"),
    hideAdultContent: on("hideAdultContent"),
    // English is the only interface language; older backups may carry "ar".
    locale: isLocale(value.locale) ? value.locale : DEFAULT_PREFERENCES.locale,
    sleepMode: on("sleepMode"),
    sleepStartVolume: within("sleepStartVolume", 0, 1, false),
    sleepEpisodeLimit: within("sleepEpisodeLimit", 1, 100, true),
  };
}
function decodePreferences(serialized: string): AppPreferences | null {
  try {
    const parsed: unknown = JSON.parse(serialized);
    if (!isRecord(parsed) || (parsed.schemaVersion !== 1 && parsed.schemaVersion !== 2) ||
      !isRecord(parsed.preferences)) return null;
    return cleanPreferences(parsed.preferences);
  } catch {
    return null;
  }
}

function readDevicePreferences(fallback: DevicePreferences): DevicePreferences {
  try {
    const raw = globalThis.localStorage?.getItem(DEVICE_PREFERENCES_STORAGE_KEY);
    if (!raw) return { ...fallback };
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return { ...fallback };
    return {
      theme: isTheme(parsed.theme) ? parsed.theme : fallback.theme,
      locale: isLocale(parsed.locale) ? parsed.locale : fallback.locale,
    };
  } catch {
    return { ...fallback };
  }
}
function persistDevicePreferences(value: DevicePreferences): void {
  try {
    globalThis.localStorage?.setItem(DEVICE_PREFERENCES_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Device-wide presentation preferences must not interrupt playback.
  }
}
function persistPreferences(preferences: AppPreferences): void {
  const stored: StoredPreferencesV2 = {
    schemaVersion: PREFERENCES_SCHEMA_VERSION,
    preferences: { ...preferences, theme: DEFAULT_PREFERENCES.theme, locale: DEFAULT_PREFERENCES.locale },
  };
  try {
    getAccountStorage().setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify(stored),
    );
  } catch (error) {
    // A late profile write is rejected by the account adapter; a full device
    // is reported so the setting does not silently revert after a restart.
    reportStorageWriteFailure(error);
  }
}

/** Profile viewing preferences are namespaced; theme and locale stay on-device. */
export function readPreferences(accountId?: string): AppPreferences {
  let profilePreferences = { ...DEFAULT_PREFERENCES };
  try {
    const storage = getAccountStorage(accountId);
    const serialized = readBackupConsistentValue(storage, PREFERENCES_STORAGE_KEY);
    if (serialized !== null) {
      profilePreferences = decodePreferences(serialized) ?? profilePreferences;
    } else {
      const legacyValue = storage.getItem(LEGACY_CINEMATIC_LIGHT_STORAGE_KEY);
      if (legacyValue !== null) {
        profilePreferences.cinematicLight = legacyValue !== "off";
      }
    }
  } catch {
    // Preserve safe defaults if account data is unavailable or corrupt.
  }
  const device = readDevicePreferences({
    theme: profilePreferences.theme,
    locale: profilePreferences.locale,
  });
  return { ...profilePreferences, ...device };
}

export function getPreference<K extends PreferenceKey>(key: K): AppPreferences[K] {
  return readPreferences()[key];
}
export function setPreference<K extends PreferenceKey>(key: K, value: AppPreferences[K]): void {
  const current = readPreferences();
  if (key === "theme" || key === "locale") {
    const next = {
      theme: key === "theme" ? value as ThemePreference : current.theme,
      locale: key === "locale" ? value as Locale : current.locale,
    };
    persistDevicePreferences(next);
    return;
  }
  persistPreferences({ ...current, [key]: value });
}
