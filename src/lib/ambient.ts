export type AmbientState = {
  src: string;
  time: number;
  playing: boolean;
};

export const AMBIENT_DESKTOP =
  typeof navigator === "undefined" || !/Android/i.test(navigator.userAgent || "");

const STORAGE_KEY = "a3:cinematic-light";

export function readAmbientPreference(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function writeAmbientPreference(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    // Storage can be unavailable; the setting simply does not persist.
  }
}

/** The halo only makes sense with a loaded video that is not filling the whole screen. */
export function shouldGlow(
  enabled: boolean,
  hasVideo: boolean,
  fullscreen: boolean,
  theater: boolean,
): boolean {
  return enabled && hasVideo && !fullscreen && !theater;
}

/** Re-seek the halo only when it drifted far enough for the jump to be worth it. */
export function haloNeedsSeek(current: number, target: number, drift = 1.5): boolean {
  return Number.isFinite(target) && Math.abs(current - target) > drift;
}
