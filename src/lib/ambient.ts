import {
  getPreference,
  setPreference,
  LEGACY_CINEMATIC_LIGHT_STORAGE_KEY,
} from "./preferences.ts";

export type AmbientState = {
  src: string;
  time: number;
  playing: boolean;
};

export const IS_DESKTOP =
  typeof navigator === "undefined" || !/Android/i.test(navigator.userAgent || "");

/** How far the desktop halo sticks out around the main window, in physical pixels. */
export const HALO_MARGIN = 160;

/** Where the halo window goes so it frames the main window on every side. */
export function haloBounds(
  position: { x: number; y: number },
  size: { width: number; height: number },
): { x: number; y: number; width: number; height: number } {
  return {
    x: position.x - HALO_MARGIN,
    y: position.y - HALO_MARGIN,
    width: size.width + HALO_MARGIN * 2,
    height: size.height + HALO_MARGIN * 2,
  };
}

/** Keep the player API stable while preferences move to the shared store. */
export function readAmbientPreference(): boolean {
  return getPreference("cinematicLight");
}

export function writeAmbientPreference(enabled: boolean): void {
  setPreference("cinematicLight", enabled);
  // Keep the previous key readable when users roll back to an older build.
  try {
    localStorage.setItem(LEGACY_CINEMATIC_LIGHT_STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    // Storage can be unavailable; the preference store degrades safely.
  }
}

/** Read whether the separate halo window should glow outside the app window. */
export function readDesktopHaloPreference(): boolean {
  return getPreference("desktopHalo");
}

export function writeDesktopHaloPreference(enabled: boolean): void {
  setPreference("desktopHalo", enabled);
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
