export const AUTO_NEXT_STORAGE_KEY = "a3:auto-next";

/** Auto Next is opt-in so playback never advances without the user's choice. */
export function readAutoNextPreference(): boolean {
  try {
    return localStorage.getItem(AUTO_NEXT_STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

/** Persist the preference locally; playback remains usable if storage is unavailable. */
export function writeAutoNextPreference(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_NEXT_STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    // Storage can be unavailable in restricted WebView contexts.
  }
}
