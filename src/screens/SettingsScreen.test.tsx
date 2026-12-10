import { beforeEach, expect, it, vi } from "vitest";
import { providerHealth, readProgress } from "../lib/api";

vi.mock("../lib/api", () => ({
  providerHealth: vi.fn().mockResolvedValue([]),
  readProgress: vi.fn(),
}));

vi.mock("../lib/backup", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/backup")>();
  return { ...actual, applyBackup: vi.fn() };
});

vi.mock("../lib/backup-file", () => ({
  pickBackupFile: vi.fn(),
  readBackupFile: vi.fn(),
  writeBackupFile: vi.fn(),
}));
import { readAmbientPreference, readDesktopHaloPreference } from "../lib/ambient";
import { readAutoNextPreference } from "../lib/auto-next";
import {
  readAutoSkipEndingPreference,
  readAutoSkipOpeningPreference,
} from "../lib/auto-skip";
import { applyBackup, createBackup } from "../lib/backup";
import { pickBackupFile, readBackupFile, writeBackupFile } from "../lib/backup-file";
import { PREFERENCES_STORAGE_KEY, readPreferences } from "../lib/preferences";
import { getAccountStorage } from "../lib/accounts";
import { render, screen, userEvent } from "../test/test-utils";
import SettingsScreen from "./SettingsScreen";

const mockReadProgress = vi.mocked(readProgress);

beforeEach(() => {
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
  mockReadProgress.mockReturnValue([]);
  vi.mocked(pickBackupFile).mockResolvedValue(null);
  vi.mocked(readBackupFile).mockResolvedValue("");
  vi.mocked(writeBackupFile).mockResolvedValue(false);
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

  expect(hideAdultContent.getAttribute("aria-checked")).toBe("true");
  expect(cinematicLight.getAttribute("aria-checked")).toBe("true");
  expect(desktopHalo.getAttribute("aria-checked")).toBe("true");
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
  expect(desktopHalo.getAttribute("aria-checked")).toBe("false");
  expect(autoNext.getAttribute("aria-checked")).toBe("true");
  expect(autoSkipOpening.getAttribute("aria-checked")).toBe("true");
  expect(autoSkipEnding.getAttribute("aria-checked")).toBe("true");
  expect(readAmbientPreference()).toBe(false);
  expect(readDesktopHaloPreference()).toBe(false);
  expect(readAutoNextPreference()).toBe(true);
  expect(readAutoSkipOpeningPreference()).toBe(true);
  expect(readAutoSkipEndingPreference()).toBe(true);

  const stored = JSON.parse(getAccountStorage().getItem(PREFERENCES_STORAGE_KEY) ?? "null");
  expect(stored.schemaVersion).toBe(2);
  expect(stored.preferences).toMatchObject({
    cinematicLight: false,
    desktopHalo: false,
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
  expect(screen.getByRole("switch", { name: "Desktop window halo" }).getAttribute("aria-checked")).toBe("false");
  expect(screen.getByRole("switch", { name: "Auto Next" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("switch", { name: "Auto Skip Opening" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("switch", { name: "Auto Skip Ending" }).getAttribute("aria-checked")).toBe("true");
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


it("previews a backup, explains Merge and Replace, and cancels without applying it", async () => {
  const user = userEvent.setup();
  const backup = createBackup({
    preferences: readPreferences(),
    library: [],
    progress: [],
    trackPreferences: {},
    volume: 1,
  });
  vi.mocked(pickBackupFile).mockResolvedValue("/backups/anime3rb.json");
  vi.mocked(readBackupFile).mockResolvedValue(JSON.stringify({
    ...backup,
    library: [{ name: "Invalid record without an identity" }],
  }));

  render(
    <SettingsScreen
      themePreference="dark"
      resolvedTheme="dark"
      onThemePreferenceChange={vi.fn()}
    />,
  );

  await user.click(screen.getByRole("button", { name: "Import" }));

  expect(await screen.findByText("Backup contents")).toBeTruthy();
  expect(screen.getByText(/Invalid records will be skipped: 1 saved-title/)).toBeTruthy();
  const merge = screen.getByRole("button", { name: "Merge" });
  const replace = screen.getByRole("button", { name: "Replace" });
  expect(merge.getAttribute("aria-pressed")).toBe("true");
  expect(replace.getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByText(/Merge keeps provider-aware titles/)).toBeTruthy();

  await user.click(replace);
  expect(replace.getAttribute("aria-pressed")).toBe("true");
  expect(merge.getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByText(/Replace clears the titles and progress/)).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByText("Backup contents")).toBeNull();
  expect(applyBackup).not.toHaveBeenCalled();
});

it("exports a profile-scoped backup and reports the saved result", async () => {
  const user = userEvent.setup();
  vi.mocked(writeBackupFile).mockResolvedValue(true);

  render(
    <SettingsScreen
      themePreference="dark"
      resolvedTheme="dark"
      onThemePreferenceChange={vi.fn()}
    />,
  );

  await user.click(screen.getByRole("button", { name: "Export" }));

  expect(await screen.findByText("Backup saved.")).toBeTruthy();
  expect(writeBackupFile).toHaveBeenCalledTimes(1);
  const exported = JSON.parse(vi.mocked(writeBackupFile).mock.calls[0][0]);
  expect(exported).toMatchObject({
    format: "anime3rb-backup",
    version: 3,
    profile: { scope: "active-profile" },
    library: [],
    progress: [],
  });
});
