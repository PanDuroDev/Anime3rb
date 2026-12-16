import { useEffect, useState } from "react";

/*
 * The island over other apps on Android (src-tauri/android/FloatingIsland.kt):
 * off until it is turned on in Settings, which also asks for Android's
 * "display over other apps" permission.
 */

const KEY = "a3:floating-island";
const listeners = new Set<() => void>();
/** Settings has just asked for the permission; Android checks this first. */
let asking = false;

export const floatingIslandAvailable = () => Boolean(window.Anime3rbAndroid?.askForIsland);

export function readFloatingIslandPreference(): boolean {
  try {
    return localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
}

/** True once after each press of the switch, so pages inside players can't open Android's settings. */
export function wantsFloatingIsland(): boolean {
  const wanted = asking;
  asking = false;
  return wanted;
}

export function onFloatingIslandChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const allowed = () => window.Anime3rbAndroid?.canShowIsland?.() === true;

export function setFloatingIsland(on: boolean) {
  try {
    if (on) localStorage.setItem(KEY, "on");
    else localStorage.removeItem(KEY);
  } catch {
    return;
  }
  for (const listener of listeners) listener();
  if (on && !allowed()) {
    asking = true;
    window.Anime3rbAndroid?.askForIsland?.();
  }
}

/** The switch's state: on only when Android allows it too. */
export function useFloatingIsland(): { on: boolean; blocked: boolean } {
  const read = () => {
    const wanted = readFloatingIslandPreference();
    const on = wanted && allowed();
    return { on, blocked: wanted && !on };
  };
  const [value, setValue] = useState(read);
  useEffect(() => {
    const update = () => setValue(read());
    const stop = onFloatingIslandChange(update);
    // Back from Android's own settings, where the permission is given or taken.
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
    };
  }, []);
  return value;
}
