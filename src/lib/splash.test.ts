import { isTauri } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setPreference } from "./preferences";
import { SPLASH_LEAVE_MS, SPLASH_MS, showSplash } from "./splash";

const splash = () => document.querySelector(".splash");

describe("opening splash", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    localStorage.clear();
  });
  afterEach(() => {
    vi.runAllTimers();
    splash()?.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("waits for play, then draws once and removes itself", () => {
    const play = showSplash();
    expect(splash()?.classList.contains("is-playing")).toBe(false);
    play();
    vi.advanceTimersByTime(500);
    expect(splash()?.classList.contains("is-playing")).toBe(true);
    vi.advanceTimersByTime(SPLASH_MS + SPLASH_LEAVE_MS);
    expect(splash()).toBeNull();
  });

  it("is not shown again after a reload", () => {
    showSplash()();
    vi.runAllTimers();
    showSplash();
    expect(splash()).toBeNull();
  });

  it.each([
    ["a tap", () => splash()!.dispatchEvent(new Event("pointerdown"))],
    ["a key press", () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }))],
  ])("is skipped by %s", (_name, skip) => {
    showSplash()();
    skip();
    expect(splash()?.classList.contains("is-leaving")).toBe(true);
    vi.advanceTimersByTime(SPLASH_LEAVE_MS);
    expect(splash()).toBeNull();
  });

  it("is left out when the system asks for less motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduced-motion") }));
    showSplash();
    expect(splash()).toBeNull();
  });

  it("takes the shape of the rounded window in the Windows app only", () => {
    showSplash();
    expect(splash()?.classList.contains("is-windowed")).toBe(false);
    splash()?.remove();
    sessionStorage.clear();
    vi.mocked(isTauri).mockReturnValue(true);
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" });
    showSplash();
    expect(splash()?.classList.contains("is-windowed")).toBe(true);
  });

  it("uses the saved theme before the app renders", () => {
    setPreference("theme", "light");
    showSplash();
    expect(document.documentElement.dataset.theme).toBe("light");
  });
});
