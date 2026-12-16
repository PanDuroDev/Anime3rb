import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { getPreference, setPreference, type ResolvedTheme, type ThemePreference } from "./preferences";

export function resolveThemePreference(
  preference: ThemePreference,
  systemTheme: ResolvedTheme,
): ResolvedTheme {
  return preference === "system" ? systemTheme : preference;
}

function readSystemTheme(): ResolvedTheme {
  try {
    if (typeof window.matchMedia !== "function") return "dark";
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    return "dark";
  }
}

function applyTheme(theme: ResolvedTheme): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

/** Sets the saved theme before React renders, for the opening splash. */
export function applyStoredTheme(): void {
  applyTheme(resolveThemePreference(getPreference("theme"), readSystemTheme()));
}

/** Apply the shared Settings theme globally and keep System in sync with the OS. */
export function useThemePreference() {
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(
    () => getPreference("theme"),
  );
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(readSystemTheme);
  const resolvedTheme = resolveThemePreference(themePreference, systemTheme);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;

    let media: MediaQueryList;
    try {
      media = window.matchMedia("(prefers-color-scheme: dark)");
    } catch {
      return;
    }

    const updateSystemTheme = () => {
      setSystemTheme(media.matches ? "dark" : "light");
    };

    updateSystemTheme();
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", updateSystemTheme);
      return () => media.removeEventListener("change", updateSystemTheme);
    }

    media.addListener(updateSystemTheme);
    return () => media.removeListener(updateSystemTheme);
  }, []);

  useLayoutEffect(() => {
    applyTheme(resolvedTheme);
  }, [resolvedTheme]);

  const setThemePreference = useCallback((preference: ThemePreference) => {
    setPreference("theme", preference);
    setThemePreferenceState(preference);
  }, []);

  return { themePreference, resolvedTheme, setThemePreference };
}
