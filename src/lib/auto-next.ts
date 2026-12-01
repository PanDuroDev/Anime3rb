import { getPreference, setPreference } from "./preferences";

/** Auto Next is opt-in and shares the app's versioned Settings store. */
export function readAutoNextPreference(): boolean {
  return getPreference("autoNext");
}

/** Persist the setting without allowing storage failures to interrupt playback. */
export function writeAutoNextPreference(enabled: boolean): void {
  setPreference("autoNext", enabled);
}
