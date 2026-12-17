import { getPreference, setPreference } from "./preferences";

/** The app's controls over YouTube's episodes instead of YouTube's own: something to turn on. */
export function readYouTubeControlsPreference(): boolean {
  return getPreference("youtubeAppControls");
}

export function writeYouTubeControlsPreference(enabled: boolean): void {
  setPreference("youtubeAppControls", enabled);
}
