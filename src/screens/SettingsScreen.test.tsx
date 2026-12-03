import { beforeEach, expect, it, vi } from "vitest";
import { readAmbientPreference, readDesktopHaloPreference } from "../lib/ambient";
import { readAutoNextPreference } from "../lib/auto-next";
import {
  readAutoSkipEndingPreference,
  readAutoSkipOpeningPreference,
} from "../lib/auto-skip";
import { PREFERENCES_STORAGE_KEY, readPreferences } from "../lib/preferences";
import { render, screen, userEvent } from "../test/test-utils";
import SettingsScreen from "./SettingsScreen";

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it("shows all settings and preserves theme and playback choices across remounts", async () => {
  const user = userEvent.setup();
  const onThemePreferenceChange = vi.fn();
  const renderSettings = () => render(
    <SettingsScreen
      themePreference="dark"
      resolvedTheme="dark"
      onThemePreferenceChange={onThemePreferenceChange}
    />,
  );
  const firstRender = renderSettings();

  expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Appearance" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Playback" })).toBeTruthy();

  expect(screen.getByRole("button", { name: /^Dark/ }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("button", { name: /^Light/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /^System/ })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /^System/ }));
  expect(onThemePreferenceChange).toHaveBeenCalledWith("system");

  const cinematicLight = screen.getByRole("switch", { name: "Cinematic light" });
  const desktopHalo = screen.getByRole("switch", { name: "Desktop window halo" });
  const autoNext = screen.getByRole("switch", { name: "Auto Next" });
  const autoSkipOpening = screen.getByRole("switch", { name: "Auto Skip Opening" });
  const autoSkipEnding = screen.getByRole("switch", { name: "Auto Skip Ending" });
  const hideAdultContent = screen.getByRole("switch", { name: "Hide adult content" });

  expect(cinematicLight.getAttribute("aria-checked")).toBe("true");
  expect(desktopHalo.getAttribute("aria-checked")).toBe("true");
  expect(autoNext.getAttribute("aria-checked")).toBe("false");
  expect(autoSkipOpening.getAttribute("aria-checked")).toBe("false");
  expect(autoSkipEnding.getAttribute("aria-checked")).toBe("false");
  expect(hideAdultContent.getAttribute("aria-checked")).toBe("true");

  await user.click(desktopHalo);
  expect(cinematicLight.getAttribute("aria-checked")).toBe("true");
  expect(readAmbientPreference()).toBe(true);
  await user.click(cinematicLight);
  await user.click(autoNext);
  await user.click(autoSkipOpening);
  await user.click(autoSkipEnding);
  await user.click(hideAdultContent);
  expect(cinematicLight.getAttribute("aria-checked")).toBe("false");
  expect(desktopHalo.getAttribute("aria-checked")).toBe("false");
  expect(autoNext.getAttribute("aria-checked")).toBe("true");
  expect(autoSkipOpening.getAttribute("aria-checked")).toBe("true");
  expect(autoSkipEnding.getAttribute("aria-checked")).toBe("true");
  expect(hideAdultContent.getAttribute("aria-checked")).toBe("false");
  expect(readPreferences().hideAdultContent).toBe(false);
  expect(readAmbientPreference()).toBe(false);
  expect(readDesktopHaloPreference()).toBe(false);
  expect(readAutoNextPreference()).toBe(true);
  expect(readAutoSkipOpeningPreference()).toBe(true);
  expect(readAutoSkipEndingPreference()).toBe(true);

  expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "null")).toEqual({
    schemaVersion: 1,
    preferences: {
      cinematicLight: false,
      desktopHalo: false,
      autoNext: true,
      theme: "dark",
      autoSkipOpening: true,
      autoSkipEnding: true,
      hideAdultContent: false,
      locale: "en",
    },
  });

  firstRender.unmount();
  renderSettings();
  expect(screen.getByRole("button", { name: /^Dark/ }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("switch", { name: "Cinematic light" }).getAttribute("aria-checked")).toBe("false");
  expect(screen.getByRole("switch", { name: "Desktop window halo" }).getAttribute("aria-checked")).toBe("false");
  expect(screen.getByRole("switch", { name: "Auto Next" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("switch", { name: "Auto Skip Opening" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("switch", { name: "Auto Skip Ending" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("switch", { name: "Hide adult content" }).getAttribute("aria-checked")).toBe("false");
});
