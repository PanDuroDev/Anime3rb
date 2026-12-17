import { getPreference, setPreference } from "./preferences";

/**
 * The app's controls over the episodes of sites that bring their own player
 * (YouTube, Dailymotion) instead of the site's: something to turn on. The
 * preference keeps the name it had when only YouTube's followed it.
 */
export function readProviderControlsPreference(): boolean {
  return getPreference("youtubeAppControls");
}

export function writeProviderControlsPreference(enabled: boolean): void {
  setPreference("youtubeAppControls", enabled);
}
