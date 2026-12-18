import { beforeEach, expect, it, vi } from "vitest";
import { providerHealth } from "../lib/api";

const platformState = vi.hoisted(() => ({ isDesktop: true }));
vi.mock("../lib/ambient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/ambient")>();
  return {
    ...actual,
    get IS_DESKTOP() { return platformState.isDesktop; },
  };
});

// The halo setting is shown on Windows only.
vi.mock("../lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/platform")>()),
  IS_WINDOWS: true,
}));
vi.mock("../lib/api", () => ({
  providerHealth: vi.fn().mockResolvedValue([]),
  readProgress: vi.fn(),
}));
import { readAmbientPreference, readDesktopHaloPreference } from "../lib/ambient";
import { readAutoNextPreference } from "../lib/auto-next";
import {
  readAutoSkipEndingPreference,
  readAutoSkipOpeningPreference,
} from "../lib/auto-skip";
import { PREFERENCES_STORAGE_KEY, readPreferences } from "../lib/preferences";
import { getAccountStorage } from "../lib/accounts";
import { render, screen, userEvent } from "../test/test-utils";
import SettingsScreen from "./SettingsScreen";
import { getExcludedSearchProviders, getSelectedProvider } from "../lib/provider-selection";

beforeEach(() => {
  platformState.isDesktop = true;
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.mocked(providerHealth).mockResolvedValue([{
    id: "anime3rb",
    name: "Anime3rb",
    status: "healthy",
    consecutiveFailures: 0,
    lastSuccessAt: 1_796_443_200_000,
    lastFailureAt: null,
    lastError: null,
    circuitOpenUntil: null,
  }]);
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
  const autoNext = screen.getByRole("switch", { name: "Auto-play next episode" });
  const autoSkipOpening = screen.getByRole("switch", { name: "Auto-skip openings" });
  const autoSkipEnding = screen.getByRole("switch", { name: "Auto-skip endings" });
  const hideAdultContent = screen.getByRole("switch", { name: "Hide adult content" });

  expect(hideAdultContent.getAttribute("aria-checked")).toBe("true");
  expect(cinematicLight.getAttribute("aria-checked")).toBe("true");
  expect(desktopHalo.getAttribute("aria-checked")).toBe("false");
  expect(autoNext.getAttribute("aria-checked")).toBe("false");
  expect(autoSkipOpening.getAttribute("aria-checked")).toBe("false");
  expect(autoSkipEnding.getAttribute("aria-checked")).toBe("false");

  await user.click(desktopHalo);
  expect(cinematicLight.getAttribute("aria-checked")).toBe("true");
  expect(readAmbientPreference()).toBe(true);
  await user.click(cinematicLight);
  await user.click(autoNext);
  await user.click(autoSkipOpening);
  await user.click(autoSkipEnding);
  await user.click(hideAdultContent);
  expect(hideAdultContent.getAttribute("aria-checked")).toBe("false");
  expect(readPreferences().hideAdultContent).toBe(false);
  expect(cinematicLight.getAttribute("aria-checked")).toBe("false");
  expect(desktopHalo.getAttribute("aria-checked")).toBe("true");
  expect(autoNext.getAttribute("aria-checked")).toBe("true");
  expect(autoSkipOpening.getAttribute("aria-checked")).toBe("true");
  expect(autoSkipEnding.getAttribute("aria-checked")).toBe("true");
  expect(readAmbientPreference()).toBe(false);
  expect(readDesktopHaloPreference()).toBe(true);
  expect(readAutoNextPreference()).toBe(true);
  expect(readAutoSkipOpeningPreference()).toBe(true);
  expect(readAutoSkipEndingPreference()).toBe(true);

  const stored = JSON.parse(getAccountStorage().getItem(PREFERENCES_STORAGE_KEY) ?? "null");
  expect(stored.schemaVersion).toBe(2);
  expect(stored.preferences).toMatchObject({
    cinematicLight: false,
    desktopHalo: true,
    autoNext: true,
    theme: "dark",
    autoSkipOpening: true,
    autoSkipEnding: true,
    hideAdultContent: false,
    locale: "en",
  });

  firstRender.unmount();
  renderSettings();
  expect(screen.getByRole("button", { name: /^Dark/ }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("switch", { name: "Cinematic light" }).getAttribute("aria-checked")).toBe("false");
  expect(screen.getByRole("switch", { name: "Desktop window halo" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("switch", { name: "Auto-play next episode" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("switch", { name: "Auto-skip openings" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("switch", { name: "Auto-skip endings" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("switch", { name: "Hide adult content" }).getAttribute("aria-checked")).toBe("false");
});


it("shows normalized provider health and refreshes it on demand", async () => {
  const user = userEvent.setup();
  render(
    <SettingsScreen
      themePreference="dark"
      resolvedTheme="dark"
      onThemePreferenceChange={vi.fn()}
    />,
  );

  expect(await screen.findByRole("heading", { name: "Providers" })).toBeTruthy();
  expect(await screen.findByText("Healthy")).toBeTruthy();
  expect(screen.getAllByText("Anime3rb").length).toBeGreaterThan(0);
  expect(screen.getByText(/Last successful request:/)).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Refresh" }));
  expect(providerHealth).toHaveBeenCalledTimes(2);
});

it("shows degraded and unavailable states with provider diagnostics", async () => {
  vi.mocked(providerHealth).mockResolvedValue([
    {
      id: "provider-a",
      name: "Provider A",
      status: "degraded",
      consecutiveFailures: 1,
      lastSuccessAt: null,
      lastFailureAt: 1_796_443_200_000,
      lastError: "HTTP 503",
      circuitOpenUntil: null,
    },
    {
      id: "provider-b",
      name: "Provider B",
      status: "unavailable",
      consecutiveFailures: 3,
      lastSuccessAt: null,
      lastFailureAt: 1_796_443_200_000,
      lastError: "circuit open",
      circuitOpenUntil: 1_796_443_230_000,
    },
  ]);

  render(
    <SettingsScreen
      themePreference="dark"
      resolvedTheme="dark"
      onThemePreferenceChange={vi.fn()}
    />,
  );

  expect(await screen.findByText("Degraded")).toBeTruthy();
  expect(screen.getByText("Unavailable")).toBeTruthy();
  expect(screen.getByText("HTTP 503")).toBeTruthy();
  expect(screen.getByText("circuit open")).toBeTruthy();
});

it("picks the content provider from the pop-up menu", async () => {
  vi.mocked(providerHealth).mockResolvedValue([
    { id: "anime3rb", name: "Anime3rb", status: "healthy", consecutiveFailures: 0, lastSuccessAt: null, lastFailureAt: null, lastError: null, circuitOpenUntil: null },
    { id: "provider-b", name: "Provider B", status: "healthy", consecutiveFailures: 0, lastSuccessAt: null, lastFailureAt: null, lastError: null, circuitOpenUntil: null },
  ]);
  const user = userEvent.setup();
  render(
    <SettingsScreen
      themePreference="dark"
      resolvedTheme="dark"
      onThemePreferenceChange={vi.fn()}
    />,
  );

  const picker = await screen.findByRole("combobox", { name: "Content provider" });
  await user.click(picker);
  await user.click(await screen.findByRole("option", { name: "Provider B" }));

  expect(getSelectedProvider()).toBe("provider-b");
  expect(screen.getByRole("combobox", { name: "Content provider" }).textContent).toContain("Provider B");
});

it("switches providers on and off for search, keeping at least one", async () => {
  localStorage.removeItem("anime3rb.search.excluded-providers");
  vi.mocked(providerHealth).mockResolvedValue([
    { id: "anime3rb", name: "Anime3rb", status: "healthy", consecutiveFailures: 0, lastSuccessAt: null, lastFailureAt: null, lastError: null, circuitOpenUntil: null },
    { id: "provider-b", name: "Provider B", status: "healthy", consecutiveFailures: 0, lastSuccessAt: null, lastFailureAt: null, lastError: null, circuitOpenUntil: null },
  ]);
  const user = userEvent.setup();
  render(
    <SettingsScreen
      themePreference="dark"
      resolvedTheme="dark"
      onThemePreferenceChange={vi.fn()}
    />,
  );

  const providerB = await screen.findByRole("switch", { name: "Search Provider B" });
  const anime3rb = screen.getByRole("switch", { name: "Search Anime3rb" });
  expect(providerB.getAttribute("aria-checked")).toBe("true");
  expect(anime3rb.getAttribute("aria-checked")).toBe("true");

  await user.click(providerB);
  expect(providerB.getAttribute("aria-checked")).toBe("false");
  expect(getExcludedSearchProviders()).toEqual(["provider-b"]);
  // The last provider in search cannot be switched off.
  expect(anime3rb.hasAttribute("disabled")).toBe(true);

  await user.click(providerB);
  expect(getExcludedSearchProviders()).toEqual([]);
  expect(anime3rb.hasAttribute("disabled")).toBe(false);
});


it("shows backup controls on phones", () => {
  platformState.isDesktop = false;
  render(
    <SettingsScreen
      themePreference="dark"
      resolvedTheme="dark"
      onThemePreferenceChange={vi.fn()}
    />,
  );

  expect(screen.getByRole("heading", { name: "Data" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Export" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Import" })).toBeTruthy();
});

it("keeps content-provider names available when the health check fails", async () => {
  localStorage.setItem("anime3rb.provider", "wyn");
  vi.mocked(providerHealth).mockRejectedValue(new Error("Provider health unavailable"));

  render(
    <SettingsScreen
      themePreference="dark"
      resolvedTheme="dark"
      onThemePreferenceChange={vi.fn()}
    />,
  );

  expect(await screen.findByText("Provider health unavailable")).toBeTruthy();
  const picker = screen.getByRole("combobox", { name: "Content provider" });
  await userEvent.click(picker);
  const ahwak = await screen.findByRole("option", { name: "Ahwak TV" });
  expect(ahwak.getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("option", { name: "Anime3rb" })).toBeTruthy();
});
