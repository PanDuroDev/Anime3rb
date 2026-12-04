import { readBackupConsistentValue } from "./backup-transaction.ts";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

/** Interface languages the app can render. */
export type Locale = "en" | "ar";

export const SUPPORTED_LOCALES: readonly Locale[] = Object.freeze(["en", "ar"]);

export interface AppPreferences {
  /** Video-matched glow rendered behind the complete app while watching. */
  cinematicLight: boolean;
  /** Video-matched halo rendered outside the desktop app window. */
  desktopHalo: boolean;
  /** Advance to the next verified catalogue episode when playback ends. */
  autoNext: boolean;
  /** Preferred application appearance. */
  theme: ThemePreference;
  /** Automatically skip verified, pure opening markers during playback. */
  autoSkipOpening: boolean;
  /** Automatically skip verified, pure ending markers during playback. */
  autoSkipEnding: boolean;
  /** Hide titles explicitly labelled as adult by their metadata source. */
  hideAdultContent: boolean;
  /** Interface language, persisted across launches. */
  locale: Locale;
}

export type PreferenceKey = keyof AppPreferences;

export const PREFERENCES_STORAGE_KEY = "a3:preferences";
export const LEGACY_CINEMATIC_LIGHT_STORAGE_KEY = "a3:cinematic-light";
export const PREFERENCES_SCHEMA_VERSION = 1;

export const DEFAULT_PREFERENCES: Readonly<AppPreferences> = Object.freeze({
  cinematicLight: true,
  desktopHalo: true,
  autoNext: false,
  theme: "dark",
  autoSkipOpening: false,
  autoSkipEnding: false,
  hideAdultContent: true,
  /** Interface language. English is the only shipped interface today. */
  locale: "en",
});

interface StoredPreferencesV1 {
  schemaVersion: 1;
  preferences: AppPreferences;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaults(): AppPreferences {
  return { ...DEFAULT_PREFERENCES };
}

function isLocale(value: unknown): value is Locale {
  return value === "en" || value === "ar";
}

function decodePreferences(serialized: string): AppPreferences | null {
  try {
    const parsed: unknown = JSON.parse(serialized);
    if (
      !isRecord(parsed) ||
      parsed.schemaVersion !== PREFERENCES_SCHEMA_VERSION ||
      !isRecord(parsed.preferences)
    ) return null;

    const theme = parsed.preferences.theme;
    const cinematicLight = typeof parsed.preferences.cinematicLight === "boolean"
      ? parsed.preferences.cinematicLight
      : DEFAULT_PREFERENCES.cinematicLight;
    return {
      cinematicLight,
      desktopHalo: typeof parsed.preferences.desktopHalo === "boolean"
        ? parsed.preferences.desktopHalo
        : cinematicLight,
      autoNext: typeof parsed.preferences.autoNext === "boolean"
        ? parsed.preferences.autoNext
        : DEFAULT_PREFERENCES.autoNext,
      theme: theme === "light" || theme === "dark" || theme === "system"
        ? theme
        : DEFAULT_PREFERENCES.theme,
      autoSkipOpening: typeof parsed.preferences.autoSkipOpening === "boolean"
        ? parsed.preferences.autoSkipOpening
        : DEFAULT_PREFERENCES.autoSkipOpening,
      autoSkipEnding: typeof parsed.preferences.autoSkipEnding === "boolean"
        ? parsed.preferences.autoSkipEnding
        : DEFAULT_PREFERENCES.autoSkipEnding,
      hideAdultContent: typeof parsed.preferences.hideAdultContent === "boolean"
        ? parsed.preferences.hideAdultContent
        : DEFAULT_PREFERENCES.hideAdultContent,
      locale: isLocale(parsed.preferences.locale)
        ? parsed.preferences.locale
        : DEFAULT_PREFERENCES.locale,
    };
  } catch {
    return null;
  }
}

function persistPreferences(preferences: AppPreferences): void {
  const stored: StoredPreferencesV1 = {
    schemaVersion: PREFERENCES_SCHEMA_VERSION,
    preferences,
  };
  try {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Disabled storage or quota errors must not break playback.
  }
}

/** Read validated preferences and migrate the original Cinematic light key once. */
export function readPreferences(): AppPreferences {
  let serialized: string | null;
  try {
    serialized = readBackupConsistentValue(localStorage, PREFERENCES_STORAGE_KEY);
  } catch {
    return defaults();
  }

  if (serialized !== null) return decodePreferences(serialized) ?? defaults();

  let legacyValue: string | null;
  try {
    legacyValue = localStorage.getItem(LEGACY_CINEMATIC_LIGHT_STORAGE_KEY);
  } catch {
    return defaults();
  }
  if (legacyValue === null) return defaults();

  const migrated: AppPreferences = {
    ...DEFAULT_PREFERENCES,
    // The old reader treated every value except "off" as enabled.
    cinematicLight: legacyValue !== "off",
    desktopHalo: legacyValue !== "off",
  };
  persistPreferences(migrated);
  return migrated;
}

export function getPreference<K extends PreferenceKey>(key: K): AppPreferences[K] {
  return readPreferences()[key];
}

export function setPreference<K extends PreferenceKey>(
  key: K,
  value: AppPreferences[K],
): void {
  persistPreferences({ ...readPreferences(), [key]: value });
}
