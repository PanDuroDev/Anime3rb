import { useEffect, useState, type ChangeEvent } from "react";
import { version as appVersion } from "../../package.json";
import UpdateWindow from "../components/update/UpdateWindow";
import { useUpdateState } from "../lib/update-center";
import { Icon } from "../ui/Icon";
import {
  readAmbientPreference,
  readDesktopHaloPreference,
  IS_DESKTOP,
  writeAmbientPreference,
  writeDesktopHaloPreference,
} from "../lib/ambient";
import { setSleepSettings, SLEEP_EPISODE_LIMITS, SLEEP_START_VOLUMES, useSleep } from "../lib/sleep-mode";
import { setStudioSound, useStudioSound } from "../lib/music-player";
import { readAutoNextPreference, writeAutoNextPreference } from "../lib/auto-next";
import { IS_IOS, IS_WINDOWS } from "../lib/platform";
import { floatingIslandAvailable, setFloatingIsland, useFloatingIsland } from "../lib/floating-island";
import { providerHealth, readProgress } from "../lib/api";
import type { ProviderHealth } from "../lib/providers";
import {
  getExcludedSearchProviders,
  getSelectedProvider,
  searchedProviders,
  setExcludedSearchProviders,
  setSelectedProvider,
  subscribeProvider,
  withProviderSearched,
} from "../lib/provider-selection";
import {
  applyBackup,
  createBackup,
  parseBackup,
  prepareBackupImport,
  summarizeBackup,
  type ParsedBackupFile,
  type ImportPolicy,
} from "../lib/backup";
import { pickBackupFile, readBackupFile, writeBackupFile } from "../lib/backup-file";
import { readPersonalLibrary } from "../lib/personal-library";
import { getAccountStorage, getAccountsStatus, subscribeAccounts } from "../lib/accounts";
import {
  resetPickerBackground,
  setPickerBackground,
} from "../lib/avatar-assets";
import { processPickerBackgroundFile } from "../lib/avatar-image";
import { readAllTrackPreferences } from "../lib/media-tracks";
import { readPreferences, setPreference, type ResolvedTheme, type ThemePreference } from "../lib/preferences";
import { Button } from "../ui/Button";
import { ImagePickButton } from "../ui/FilePickButton";
import { SelectRow, SettingsCard, SettingsNote, SettingsRow, SettingsSection, Switch, SwitchRow } from "../ui/Settings";
import { AccountIdentity } from "../components/ProfileAvatar";
import { usePickerBackground } from "../lib/use-picker-background";
import {
  readAutoSkipEndingPreference,
  readAutoSkipOpeningPreference,
  writeAutoSkipEndingPreference,
  writeAutoSkipOpeningPreference,
} from "../lib/auto-skip";
import { countOf, errorText } from "../lib/text";

type SettingsScreenProps = {
  themePreference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  onThemePreferenceChange: (preference: ThemePreference) => void;
  onOpenAccount?: () => void;
};

function readProfileVolume(): number {
  const stored = getAccountStorage().getItem("a3:volume");
  if (stored === null) return 1;
  const value = Number(stored);
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : 1;
}

function healthLabel(status: ProviderHealth["status"]): string {
  switch (status) {
    case "healthy": return "Healthy";
    case "degraded": return "Degraded";
    case "unavailable": return "Unavailable";
    default: return "Not checked";
  }
}

const THEME_OPTIONS: Array<{ value: ThemePreference; title: string }> = [
  { value: "light", title: "Light" },
  { value: "dark", title: "Dark" },
  { value: "system", title: "System" },
];

/** When a provider last answered, and what it last said. */
function ProviderDetails({ provider }: { provider: ProviderHealth }) {
  const { lastSuccessAt, lastFailureAt, circuitOpenUntil } = provider;
  return (
    <>
      {(lastSuccessAt !== null || lastFailureAt !== null || circuitOpenUntil !== null) && (
        // Folded so five providers still fit on one screen; an error stays visible below.
        <details className="provider-health-details" open={provider.status === "unavailable"}>
          <summary>Details<Icon name="chevron-down" size={12} /></summary>
          {lastSuccessAt !== null && <p>Last successful request: {new Date(lastSuccessAt).toLocaleString()}</p>}
          {lastFailureAt !== null && <p>Last failed request: {new Date(lastFailureAt).toLocaleString()}</p>}
          {circuitOpenUntil !== null && <p>Circuit open until: {new Date(circuitOpenUntil).toLocaleTimeString()}</p>}
        </details>
      )}
      {provider.lastError && <p className="provider-health-error">{provider.lastError}</p>}
    </>
  );
}

/** A preference that is read once and written each time it is switched. */
function useStoredSwitch(read: () => boolean, write: (on: boolean) => void) {
  const [on, setOn] = useState(read);
  return {
    on,
    onToggle: () => {
      setOn(!on);
      write(!on);
    },
  };
}

/** Everything a backup holds, as it is on this device now. */
const currentData = () => ({
  preferences: readPreferences(),
  library: readPersonalLibrary(),
  progress: readProgress(),
  trackPreferences: readAllTrackPreferences(),
  volume: readProfileVolume(),
});

export default function SettingsScreen({
  themePreference,
  resolvedTheme,
  onThemePreferenceChange,
  onOpenAccount,
}: SettingsScreenProps) {
  const cinematicLight = useStoredSwitch(readAmbientPreference, writeAmbientPreference);
  const floatingIsland = useFloatingIsland();
  const { settings: sleep } = useSleep();
  const studioSound = useStudioSound();
  const desktopHalo = useStoredSwitch(readDesktopHaloPreference, writeDesktopHaloPreference);
  const autoNext = useStoredSwitch(readAutoNextPreference, writeAutoNextPreference);
  const autoSkipOpening = useStoredSwitch(readAutoSkipOpeningPreference, writeAutoSkipOpeningPreference);
  const autoSkipEnding = useStoredSwitch(readAutoSkipEndingPreference, writeAutoSkipEndingPreference);
  const hideAdultContent = useStoredSwitch(
    () => readPreferences().hideAdultContent,
    (on) => setPreference("hideAdultContent", on),
  );
  const [busy, setBusy] = useState(false);
  const [pendingBackup, setPendingBackup] = useState<ParsedBackupFile | null>(null);
  const [policy, setPolicy] = useState<ImportPolicy>("merge");
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [updatesOpen, setUpdatesOpen] = useState(false);
  const { update: newVersion } = useUpdateState();
  const [providers, setProviders] = useState<ProviderHealth[]>([]);
  const [providersLoading, setProvidersLoading] = useState(true);
  const [providersError, setProvidersError] = useState<string | null>(null);
  const [selectedProvider, setSelectedProviderId] = useState(getSelectedProvider);
  const [excludedFromSearch, setExcludedFromSearch] = useState(getExcludedSearchProviders);
  const [backgroundRevision, setBackgroundRevision] = useState(0);
  const backgroundUrl = usePickerBackground(backgroundRevision);
  const [backgroundError, setBackgroundError] = useState("");
  const [accountsStatus, setAccountsStatus] = useState(getAccountsStatus);
  const account = accountsStatus.corrupt ? null : accountsStatus.current;
  useEffect(() => subscribeAccounts(() => setAccountsStatus(getAccountsStatus())), []);
  const currentAppearance = resolvedTheme === "dark" ? "Dark" : "Light";

  const onPickerBackgroundChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBackgroundError("");
    try {
      const processed = await processPickerBackgroundFile(file);
      const updatedAt = Date.now();
      await setPickerBackground(
        { ...processed.image, updatedAt },
        processed.poster && { ...processed.poster, updatedAt },
      );
      setBackgroundRevision((value) => value + 1);
    } catch (caught) {
      setBackgroundError(errorText(caught, "Could not use that background."));
    }
  };

  const clearPickerBackground = async () => {
    setBackgroundError("");
    try {
      await resetPickerBackground();
      setBackgroundRevision((value) => value + 1);
    } catch (caught) {
      setBackgroundError(errorText(caught, "Could not reset the background."));
    }
  };

  const refreshProviderHealth = async () => {
    setProvidersLoading(true);
    setProvidersError(null);
    try {
      setProviders(await providerHealth());
    } catch (error) {
      setProvidersError(errorText(error, "Could not load provider health."));
    } finally {
      setProvidersLoading(false);
    }
  };

  useEffect(() => {
    void refreshProviderHealth();
  }, []);

  useEffect(
    () => subscribeProvider(() => {
      setSelectedProviderId(getSelectedProvider());
      setExcludedFromSearch(getExcludedSearchProviders());
    }),
    []
  );

  const resetBackupMessages = () => {
    setNotice(null);
    setProblem(null);
  };

  const exportBackup = async () => {
    resetBackupMessages();
    setBusy(true);
    try {
      const backup = createBackup(currentData());
      if (await writeBackupFile(JSON.stringify(backup, null, 2))) {
        setNotice("Backup saved.");
      }
    } catch (error) {
      setProblem(errorText(error, "Could not export your data."));
    } finally {
      setBusy(false);
    }
  };

  const chooseBackup = async () => {
    resetBackupMessages();
    setBusy(true);
    try {
      const path = await pickBackupFile();
      if (path) setPendingBackup(parseBackup(await readBackupFile(path)));
    } catch (error) {
      setProblem(errorText(error, "Could not read that backup."));
    } finally {
      setBusy(false);
    }
  };

  const confirmImport = () => {
    if (!pendingBackup) return;
    resetBackupMessages();
    setBusy(true);
    try {
      applyBackup(prepareBackupImport(currentData(), pendingBackup, policy), getAccountStorage());
      const skipped = pendingBackup.importReport.skippedLibrary + pendingBackup.importReport.skippedProgress;
      setNotice(skipped > 0
        ? `Backup imported. Skipped ${countOf(skipped, "invalid record")}. Reloading…`
        : "Backup imported. Reloading…");
      window.location.reload();
    } catch (error) {
      setProblem(errorText(error, "Could not import that backup."));
      setBusy(false);
    }
  };

  const pendingSummary = pendingBackup ? summarizeBackup(pendingBackup) : null;

  return (
    <section className="settings-page" aria-labelledby="settings-title">
      <header className="settings-intro">
        <h1 id="settings-title">Settings</h1>
      </header>

      {onOpenAccount && (
        <SettingsSection id="settings-account-title" title="Account">
          <SettingsCard>
            <div className="settings-row">
              {account ? (
                <AccountIdentity account={account} large />
              ) : (
                <div className="settings-row-copy"><h3>Local profiles</h3></div>
              )}
              <div className="settings-actions">
                <Button onClick={onOpenAccount}>Manage account</Button>
              </div>
            </div>
          </SettingsCard>
        </SettingsSection>
      )}

      <SettingsSection id="settings-appearance-title" title="Appearance">
        <SettingsCard>
          <SettingsRow
            className="settings-theme-row"
            title="Theme"
            details={themePreference === "system" && <p aria-live="polite">Matches your device. Using {currentAppearance} mode.</p>}
          >
            <div className="theme-options" role="group" aria-label="Theme">
              {THEME_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  className="theme-option"
                  type="button"
                  aria-pressed={themePreference === option.value}
                  onClick={() => onThemePreferenceChange(option.value)}
                >
                  <span className={`theme-option-preview is-${option.value}`} aria-hidden="true">
                    <i /><i /><i />
                  </span>
                  <span className="theme-option-title">{option.title}</span>
                </button>
              ))}
            </div>
          </SettingsRow>
          <SettingsRow title="Profile picker background" description="Shown on Who's watching? Images up to 20 MB.">
            <div className="settings-actions">
              <ImagePickButton label="Profile picker background image" onChange={(event) => void onPickerBackgroundChange(event)} />
              {backgroundUrl && <Button onClick={() => void clearPickerBackground()}>Remove background</Button>}
            </div>
          </SettingsRow>
          {backgroundError && <SettingsNote tone="error">{backgroundError}</SettingsNote>}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection id="settings-playback-title" title="Playback">
        <SettingsCard>
          <SwitchRow title="Auto-play next episode" description="Plays the next episode when one ends." {...autoNext} />
          <SwitchRow title="Auto-skip openings" description="Skips known openings." {...autoSkipOpening} />
          <SwitchRow title="Auto-skip endings" description="Skips known endings." {...autoSkipEnding} />
          <SwitchRow title="Cinematic light" description="A soft glow that matches the video." {...cinematicLight} />
          <SwitchRow
            title="Studio sound for music"
            description="A light room echo that rings on when a song stops. On metered connections, some YouTube songs play without it."
            on={studioSound}
            onToggle={() => setStudioSound(!studioSound)}
          />
          {floatingIslandAvailable() && (
            <SwitchRow
              title="Island over other apps"
              description={floatingIsland.blocked
                ? "Android hasn't allowed it yet. Turn it on and allow “Display over other apps”."
                : "Shows the song under the front camera after you leave the app."}
              on={floatingIsland.on}
              onToggle={() => setFloatingIsland(!floatingIsland.on)}
            />
          )}
          {IS_DESKTOP && IS_WINDOWS && (
            <SwitchRow title="Desktop window halo" description="Extends the glow outside the window." {...desktopHalo} />
          )}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection id="settings-sleep-title" title="Sleep mode" note="For watching in bed. It works on this device, for every profile.">
        <SettingsCard hasSelect>
          <SwitchRow
            title="Sleep mode"
            description="Dims the video and slowly lowers its volume. After the last episode it asks, then closes the app."
            on={sleep.enabled}
            onToggle={() => setSleepSettings({ enabled: !sleep.enabled })}
          />
          {sleep.enabled && (
            <>
              <SelectRow
                title="Stop after"
                description="You can always allow one more."
                value={String(sleep.episodeLimit)}
                options={SLEEP_EPISODE_LIMITS.map((count) => ({ value: String(count), label: countOf(count, "episode") }))}
                onChange={(value) => setSleepSettings({ episodeLimit: Number(value) })}
              />
              <SelectRow
                title="Starting volume"
                description="Goes down to 10% from here, and never above your own volume."
                value={String(sleep.startVolume)}
                options={SLEEP_START_VOLUMES.map((level) => ({ value: String(level), label: `${level}%` }))}
                onChange={(value) => setSleepSettings({ startVolume: Number(value) })}
              />
            </>
          )}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection id="settings-content-title" title="Content">
        <SettingsCard hasSelect>
          <SelectRow
            title="Content provider"
            description="Used for Home and Browse, and opened first when a title is on several providers."
            value={selectedProvider}
            options={[
              ...(providers.some((provider) => provider.id === selectedProvider)
                ? []
                : [{ value: selectedProvider, label: selectedProvider }]),
              ...providers.map((provider) => ({ value: provider.id, label: provider.name })),
            ]}
            onChange={setSelectedProvider}
          />
          <SwitchRow title="Hide adult content" description="Hides titles rated adult by their source." {...hideAdultContent} />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        id="settings-providers-title"
        title="Providers"
        note="Turn a provider off to leave it out of search."
        action={<Button disabled={providersLoading} onClick={refreshProviderHealth}>Refresh</Button>}
      >
        <SettingsCard>
          <div className="settings-provider-health" aria-live="polite" aria-busy={providersLoading}>
            {providersLoading && <SettingsNote role="status">Checking provider health…</SettingsNote>}
            {providersError && <SettingsNote tone="error">{providersError}</SettingsNote>}
            {!providersLoading && !providersError && providers.length === 0 && (
              <SettingsNote>No providers are registered.</SettingsNote>
            )}
            {providers.map((provider) => {
              const searched = searchedProviders(providers, excludedFromSearch);
              const inSearch = searched.some((entry) => entry.id === provider.id);
              // The last provider in search stays on: search needs somewhere to look.
              const onlyOne = inSearch && searched.length === 1;
              return (
                <SettingsRow
                  key={provider.id}
                  title={provider.name}
                  description={(
                    <>
                      <span className={`provider-health-state is-${provider.status}`}>
                        {healthLabel(provider.status)}
                      </span>
                      {provider.consecutiveFailures > 0 ? ` · ${countOf(provider.consecutiveFailures, "consecutive failure")}` : ""}
                    </>
                  )}
                  details={<ProviderDetails provider={provider} />}
                >
                  <Switch
                    label={`Search ${provider.name}`}
                    title={onlyOne ? "Search needs at least one provider" : `Include ${provider.name} in search`}
                    on={inSearch}
                    disabled={onlyOne}
                    onToggle={() => setExcludedSearchProviders(
                      withProviderSearched(providers, excludedFromSearch, provider.id, !inSearch),
                    )}
                  />
                </SettingsRow>
              );
            })}
          </div>
        </SettingsCard>
      </SettingsSection>

      {IS_DESKTOP && (
        <SettingsSection id="settings-data-title" title="Data" note="Library, progress and preferences of this profile.">
          <SettingsCard className="settings-card-data">
            <div className="settings-card-content" aria-busy={busy}>
              <SettingsRow title="Backup file" description="A JSON file without passwords or pictures.">
                <div className="settings-actions">
                  <Button disabled={busy} onClick={exportBackup}>Export</Button>
                  <Button disabled={busy} onClick={chooseBackup}>Import</Button>
                </div>
              </SettingsRow>

              {pendingBackup && pendingSummary && (
                <div role="group" aria-label="Review backup import">
                  <SettingsRow
                    title="Backup contents"
                    description={`This backup has ${pendingSummary.favorites} favorites, ${pendingSummary.watchlist} watchlist titles and ${pendingSummary.progress} watch entries.`}
                  />
                  {(pendingBackup.importReport.skippedLibrary > 0 ||
                    pendingBackup.importReport.skippedProgress > 0) && (
                    <SettingsNote tone="warning" mark>
                      Invalid records will be skipped: {pendingBackup.importReport.skippedLibrary} saved-title
                      and {pendingBackup.importReport.skippedProgress} watch-progress entries.
                    </SettingsNote>
                  )}
                  <SettingsRow title="Import mode" description={policy === "merge" ? "Keeps both, with the furthest progress." : "Uses only the backup."}>
                    <div className="settings-actions" role="group" aria-label="Import mode">
                      <Button aria-pressed={policy === "merge"} onClick={() => setPolicy("merge")}>Merge</Button>
                      <Button aria-pressed={policy === "replace"} onClick={() => setPolicy("replace")}>Replace</Button>
                    </div>
                  </SettingsRow>
                  <div className="settings-row account-row-end">
                    <div className="settings-actions">
                      <Button disabled={busy} onClick={() => setPendingBackup(null)}>Cancel</Button>
                      <Button variant="primary" className="settings-primary" disabled={busy} onClick={confirmImport}>Import backup</Button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {busy && (
              <p className="settings-working" role="status" aria-live="polite">
                <span className="settings-working-mark" aria-hidden="true" />
                Working…
              </p>
            )}
            {notice && <SettingsNote tone="success" mark>{notice}</SettingsNote>}
            {problem && <SettingsNote tone="error" mark>{problem}</SettingsNote>}
          </SettingsCard>
        </SettingsSection>
      )}

      <SettingsSection id="settings-updates-title" title="Updates">
        <SettingsCard>
          <SettingsRow
            title={`Version ${appVersion}`}
            description={newVersion
              ? `Version ${newVersion.version} is available.`
              : IS_DESKTOP
                ? "Updates install in place."
                : IS_IOS
                  ? "Updates download as an IPA for your sideloading app."
                  : "Updates download as an APK."}
          >
            <div className="settings-actions">
              <Button onClick={() => setUpdatesOpen(true)}>{newVersion ? "Show update" : "Check for updates"}</Button>
            </div>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      {updatesOpen && <UpdateWindow onClose={() => setUpdatesOpen(false)} />}
    </section>
  );
}
