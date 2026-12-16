import { isTauri } from "@tauri-apps/api/core";
import mark from "../assets/splash-mark.svg?raw";
import { applyStoredTheme } from "./use-theme-preference";

const SHOWN_KEY = "kurogane.splash-shown";
/** The length of the drawing in splash.css, then its fade. */
export const SPLASH_MS = 2150;
export const SPLASH_LEAVE_MS = 280;

/** True once per launch. sessionStorage survives a reload but not a restart. */
function firstShowing(): boolean {
  try {
    if (sessionStorage.getItem(SHOWN_KEY)) return false;
    sessionStorage.setItem(SHOWN_KEY, "1");
    return true;
  } catch {
    // Without sessionStorage a reload cannot be told from a launch.
    return false;
  }
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** The same test App uses: only the Windows app draws its own window shape. */
function inRoundedWindow(): boolean {
  return isTauri() && /Windows/i.test(navigator.userAgent);
}

/** Keeps the page clear until something is drawn, or it shows as a square window first. */
export function clearEmptyWindow(): void {
  document.documentElement.classList.toggle("is-rounded-window", inRoundedWindow());
}

/**
 * Covers the app with the opening splash. Returns the function that starts the
 * drawing: call it after the first render, so mounting the app does not eat
 * the first frames. A tap or a key press skips the splash.
 */
export function showSplash(): () => void {
  if (prefersReducedMotion() || !firstShowing()) return () => {};
  applyStoredTheme();

  const splash = document.createElement("div");
  splash.className = "splash";
  splash.classList.toggle("is-windowed", inRoundedWindow());
  splash.setAttribute("aria-hidden", "true");
  splash.innerHTML = mark;
  document.body.append(splash);

  let endTimer: number | undefined;
  let leaving = false;
  const leave = () => {
    if (leaving) return;
    leaving = true;
    window.clearTimeout(endTimer);
    window.removeEventListener("keydown", leave, true);
    splash.classList.add("is-leaving");
    window.setTimeout(() => splash.remove(), SPLASH_LEAVE_MS);
  };
  splash.addEventListener("pointerdown", leave);
  window.addEventListener("keydown", leave, true);

  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    splash.classList.add("is-playing");
    if (!leaving) endTimer = window.setTimeout(leave, SPLASH_MS);
  };
  return () => {
    requestAnimationFrame(() => requestAnimationFrame(start));
    // A hidden window gets no animation frames; the splash must still end.
    window.setTimeout(start, 500);
  };
}
