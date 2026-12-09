import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DEVICE_PREFERENCES_STORAGE_KEY } from "./preferences";
import { useThemePreference } from "./use-theme-preference";

const originalMatchMedia = window.matchMedia;

function installMatchMedia(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const media = {
    media: "(prefers-color-scheme: dark)",
    get matches() {
      return matches;
    },
    onchange: null,
    addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
      listeners.add(listener as unknown as (event: MediaQueryListEvent) => void);
    },
    removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
      listeners.delete(listener as unknown as (event: MediaQueryListEvent) => void);
    },
    addListener: (listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
    removeListener: (listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
    dispatchEvent: () => true,
  } as unknown as MediaQueryList;

  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => media,
  });

  return {
    change(nextMatches: boolean) {
      matches = nextMatches;
      const event = { matches, media: media.media } as MediaQueryListEvent;
      for (const listener of listeners) listener(event);
    },
  };
}

afterEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  document.documentElement.style.removeProperty("color-scheme");
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: originalMatchMedia,
  });
});

describe("useThemePreference", () => {
  it("persists a selected appearance in the shared preference store", () => {
    const { result } = renderHook(() => useThemePreference());

    act(() => result.current.setThemePreference("light"));

    expect(result.current.themePreference).toBe("light");
    expect(result.current.resolvedTheme).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(JSON.parse(localStorage.getItem(DEVICE_PREFERENCES_STORAGE_KEY) ?? "null").theme)
      .toBe("light");
  });

  it("follows operating-system changes while System is selected", () => {
    const system = installMatchMedia(true);
    const { result } = renderHook(() => useThemePreference());

    act(() => result.current.setThemePreference("system"));
    expect(result.current.resolvedTheme).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");

    act(() => system.change(false));
    expect(result.current.resolvedTheme).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("keeps explicit Light and Dark choices independent of system changes", () => {
    const system = installMatchMedia(true);
    const { result } = renderHook(() => useThemePreference());

    act(() => result.current.setThemePreference("light"));
    act(() => system.change(true));

    expect(result.current.resolvedTheme).toBe("light");
  });
});
