import { useEffect, useState, type ChangeEvent } from "react";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { version as appVersion } from "../../package.json";
import UpdateWindow from "../components/UpdateWindow";
import { useUpdateState } from "../lib/update-center";
import { Icon } from "../components/Icon";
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
import { accountInitials, getAccountStorage, getAccountsStatus, subscribeAccounts } from "../lib/accounts";
import {
  getPickerBackground,
  getPickerBackgroundPoster,
  resetPickerBackground,
  setPickerBackground,
} from "../lib/avatar-assets";
import { processPickerBackgroundFile } from "../lib/avatar-image";
import { readAllTrackPreferences } from "../lib/media-tracks";
import { readPreferences, setPreference, type ResolvedTheme, type ThemePreference } from "../lib/preferences";
import BrowseSelect from "../components/BrowseSelect";
import FilePickButton from "../components/FilePickButton";
import { ProfileAvatarImage } from "../components/ProfileAvatar";
import {
  readAutoSkipEndingPreference,
  readAutoSkipOpeningPreference,
  writeAutoSkipEndingPreference,
  writeAutoSkipOpeningPreference,
} from "../lib/auto-skip";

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

/** One on/off setting: what it does at the start of the row, its switch at the end. */
function SwitchRow({ title, description, on, onToggle }: {
  title: string;
  description: string;
  on: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="settings-row">
      <div className="settings-row-copy">
        <h3>{title}</h3>
        <p>{description}</p>
      </div>
      <button className="settings-switch" type="button" role="switch" aria-label={title} aria-checked={on} onClick={onToggle}>
        <ToggleSwitch on={on} />
      </button>
    </div>
  );
}

export default function SettingsScreen({
  themePreference,
  resolvedTheme,
  onThemePreferenceChange,
  onOpenAccount,
}: SettingsScreenProps) {
  const [cinematicLight, setCinematicLight] = useState(readAmbientPreference);
  const floatingIsland = useFloatingIsland();
  const { settings: sleep } = useSleep();
  const studioSound = useStudioSound();
  const [desktopHalo, setDesktopHalo] = useState(readDesktopHaloPreference);
  const [autoNext, setAutoNext] = useState(readAutoNextPreference);
  const [autoSkipOpening, setAutoSkipOpening] = useState(readAutoSkipOpeningPreference);
  const [autoSkipEnding, setAutoSkipEnding] = useState(readAutoSkipEndingPreference);
  const [hideAdultContent, setHideAdultContent] = useState(() => readPreferences().hideAdultContent);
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
  const [backgroundUrl, setBackgroundUrl] = useState<string | null>(null);
  const [backgroundRevision, setBackgroundRevision] = useState(0);
  const [backgroundError, setBackgroundError] = useState("");
  const [accountsStatus, setAccountsStatus] = useState(getAccountsStatus);
  const account = accountsStatus.corrupt ? null : accountsStatus.current;
  useEffect(() => subscribeAccounts(() => setAccountsStatus(getAccountsStatus())), []);
  const currentAppearance = resolvedTheme === "dark" ? "Dark" : "Light";

  useEffect(() => {
    let disposed = false;
    let objectUrl: string | null = null;
    void Promise.all([getPickerBackground(), getPickerBackgroundPoster()]).then(([asset, poster]) => {
      if (disposed) return;
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const chosen = reduced && poster ? poster : asset;
      if (!chosen) {
        setBackgroundUrl(null);
        return;
      }
      objectUrl = URL.createObjectURL(chosen.blob);
      setBackgroundUrl(objectUrl);
    });
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setBackgroundUrl(null);
    };
  }, [backgroundRevision]);

  const onPickerBackgroundChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBackgroundError("");
    try {
      const processed = await processPickerBackgroundFile(file);
      await setPickerBackground(
        {
          blob: processed.image.blob,
          mime: processed.image.mime,
          width: processed.image.width,
          height: processed.image.height,
          animated: processed.image.animated,
          updatedAt: Date.now(),
        },
        processed.poster && {
          blob: processed.poster.blob,
          mime: processed.poster.mime,
          width: processed.poster.width,
          height: processed.poster.height,
          animated: false,
          updatedAt: Date.now(),
        },
      );
      setBackgroundRevision((value) => value + 1);
    } catch (caught) {
      setBackgroundError(caught instanceof Error ? caught.message : "Could not use that background.");
    }
  };

  const clearPickerBackground = async () => {
    setBackgroundError("");
    try {
      await resetPickerBackground();
      setBackgroundRevision((value) => value + 1);
    } catch (caught) {
      setBackgroundError(caught instanceof Error ? caught.message : "Could not reset the background.");
    }
  };

  const refreshProviderHealth = async () => {
    setProvidersLoading(true);
    setProvidersError(null);
    try {
      setProviders(await providerHealth());
    } catch (error) {
      setProvidersError(error instanceof Error ? error.message : "Could not load provider health.");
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

  const toggleCinematicLight = () => {
    const next = !cinematicLight;
    setCinematicLight(next);
    writeAmbientPreference(next);
  };

  const toggleDesktopHalo = () => {
    const next = !desktopHalo;
    setDesktopHalo(next);
    writeDesktopHaloPreference(next);
  };

  const toggleAutoNext = () => {
    const enabled = !autoNext;
    setAutoNext(enabled);
    writeAutoNextPreference(enabled);
  };

  const toggleAutoSkipOpening = () => {
    const enabled = !autoSkipOpening;
    setAutoSkipOpening(enabled);
    writeAutoSkipOpeningPreference(enabled);
  };

  const toggleAutoSkipEnding = () => {
    const enabled = !autoSkipEnding;
    setAutoSkipEnding(enabled);
    writeAutoSkipEndingPreference(enabled);
  };

  const toggleHideAdultContent = () => {
    const enabled = !hideAdultContent;
    setHideAdultContent(enabled);
    setPreference("hideAdultContent", enabled);
  };

  const resetBackupMessages = () => {
    setNotice(null);
    setProblem(null);
  };

  const exportBackup = async () => {
    resetBackupMessages();
    setBusy(true);
    try {
      const backup = createBackup({
        preferences: readPreferences(),
        library: readPersonalLibrary(),
        progress: readProgress(),
        trackPreferences: readAllTrackPreferences(),
        volume: readProfileVolume(),
      });
      if (await writeBackupFile(JSON.stringify(backup, null, 2))) {
        setNotice("Backup saved.");
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not export your data.");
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
      setProblem(error instanceof Error ? error.message : "Could not read that backup.");
    } finally {
      setBusy(false);
    }
  };

  const confirmImport = () => {
    if (!pendingBackup) return;
    resetBackupMessages();
    setBusy(true);
    try {
      const current = {
        preferences: readPreferences(),
        library: readPersonalLibrary(),
        progress: readProgress(),
        trackPreferences: readAllTrackPreferences(),
        volume: readProfileVolume(),
      };
      applyBackup(prepareBackupImport(current, pendingBackup, policy), getAccountStorage());
      const skipped = pendingBackup.importReport.skippedLibrary + pendingBackup.importReport.skippedProgress;
      setNotice(skipped > 0
        ? "Backup imported. Skipped " + skipped + " invalid record" + (skipped === 1 ? "" : "s") + ". Reloading…"
        : "Backup imported. Reloading…");
      window.location.reload();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not import that backup.");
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
        <section className="settings-section" aria-labelledby="settings-account-title">
          <div className="settings-section-heading">
            <h2 id="settings-account-title">Account</h2>
          </div>
          <div className="settings-card">
            <div className="settings-row">
              {account ? (
                <div className="account-identity">
                  <ProfileAvatarImage avatar={account.avatar} large initials={accountInitials(account.displayName, account.email)} />
                  <div className="account-identity-copy">
                    <strong>{account.displayName || account.email || "Guest"}</strong>
                    <small>{account.kind === "guest" ? "Guest profile" : account.email}</small>
                  </div>
                </div>
              ) : (
                <div className="settings-row-copy"><h3>Local profiles</h3></div>
              )}
              <div className="settings-actions">
                <button className="settings-action" type="button" onClick={onOpenAccount}>Manage account</button>
              </div>
            </div>
          </div>
        </section>
      )}

      <section className="settings-section" aria-labelledby="settings-appearance-title">
        <div className="settings-section-heading">
          <h2 id="settings-appearance-title">Appearance</h2>
        </div>
        <div className="settings-card">
          <div className="settings-row settings-theme-row">
            <div className="settings-row-copy">
              <h3>Theme</h3>
              {themePreference === "system" && <p aria-live="polite">Matches your device. Using {currentAppearance} mode.</p>}
            </div>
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
          </div>
          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Profile picker background</h3>
              <p>Shown on Who's watching? Images up to 20 MB.</p>
            </div>
            <div className="settings-actions">
              <FilePickButton
                accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp"
                label="Profile picker background image"
                onChange={(event) => void onPickerBackgroundChange(event)}
              />
              {backgroundUrl && (
                <button className="settings-action" type="button" onClick={() => void clearPickerBackground()}>
                  Remove background
                </button>
              )}
            </div>
          </div>
          {backgroundError && <p className="settings-note state-error" role="alert">{backgroundError}</p>}
        </div>
      </section>

      <section className="settings-section" aria-labelledby="settings-playback-title">
        <div className="settings-section-heading">
          <h2 id="settings-playback-title">Playback</h2>
        </div>
        <div className="settings-card">
          <SwitchRow title="Auto-play next episode" description="Plays the next episode when one ends." on={autoNext} onToggle={toggleAutoNext} />
          <SwitchRow title="Auto-skip openings" description="Skips known openings." on={autoSkipOpening} onToggle={toggleAutoSkipOpening} />
          <SwitchRow title="Auto-skip endings" description="Skips known endings." on={autoSkipEnding} onToggle={toggleAutoSkipEnding} />
          <SwitchRow title="Cinematic light" description="A soft glow that matches the video." on={cinematicLight} onToggle={toggleCinematicLight} />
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
            <SwitchRow title="Desktop window halo" description="Extends the glow outside the window." on={desktopHalo} onToggle={toggleDesktopHalo} />
          )}
        </div>
      </section>

      <section className="settings-section" aria-labelledby="settings-sleep-title">
        <div className="settings-section-heading">
          <div>
            <h2 id="settings-sleep-title">Sleep mode</h2>
            <p>For watching in bed. It works on this device, for every profile.</p>
          </div>
        </div>
        <div className="settings-card has-select">
          <SwitchRow
            title="Sleep mode"
            description="Dims the video and slowly lowers its volume. After the last episode it asks, then closes the app."
            on={sleep.enabled}
            onToggle={() => setSleepSettings({ enabled: !sleep.enabled })}
          />
          {sleep.enabled && (
            <>
              <div className="settings-row">
                <div className="settings-row-copy">
                  <h3>Stop after</h3>
                  <p>You can always allow one more.</p>
                </div>
                <div className="settings-provider-select">
                  <BrowseSelect
                    label="Stop after"
                    value={String(sleep.episodeLimit)}
                    options={SLEEP_EPISODE_LIMITS.map((count) => ({ value: String(count), label: count === 1 ? "1 episode" : `${count} episodes` }))}
                    onChange={(value) => setSleepSettings({ episodeLimit: Number(value) })}
                  />
                </div>
              </div>
              <div className="settings-row">
                <div className="settings-row-copy">
                  <h3>Starting volume</h3>
                  <p>Goes down to 10% from here, and never above your own volume.</p>
                </div>
                <div className="settings-provider-select">
                  <BrowseSelect
                    label="Starting volume"
                    value={String(sleep.startVolume)}
                    options={SLEEP_START_VOLUMES.map((level) => ({ value: String(level), label: `${level}%` }))}
                    onChange={(value) => setSleepSettings({ startVolume: Number(value) })}
                  />
                </div>
              </div>
            </>
          )}
        </div>
      </section>

      <section className="settings-section" aria-labelledby="settings-content-title">
        <div className="settings-section-heading">
          <h2 id="settings-content-title">Content</h2>
        </div>
        <div className="settings-card has-select">
          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Content provider</h3>
              <p>Used for Home and Browse, and opened first when a title is on several providers.</p>
            </div>
            <div className="settings-provider-select">
              <BrowseSelect
                label="Content provider"
                value={selectedProvider}
                options={[
                  ...(providers.some((provider) => provider.id === selectedProvider)
                    ? []
                    : [{ value: selectedProvider, label: selectedProvider }]),
                  ...providers.map((provider) => ({ value: provider.id, label: provider.name })),
                ]}
                onChange={setSelectedProvider}
              />
            </div>
          </div>
          <SwitchRow title="Hide adult content" description="Hides titles rated adult by their source." on={hideAdultContent} onToggle={toggleHideAdultContent} />
        </div>
      </section>

      <section className="settings-section" aria-labelledby="settings-providers-title">
        <div className="settings-section-heading">
          <div>
            <h2 id="settings-providers-title">Providers</h2>
            <p>Turn a provider off to leave it out of search.</p>
          </div>
          <div className="settings-actions">
            <button className="settings-action" type="button" disabled={providersLoading} onClick={refreshProviderHealth}>
              Refresh
            </button>
          </div>
        </div>
        <div className="settings-card">
          <div className="settings-provider-health" aria-live="polite" aria-busy={providersLoading}>
            {providersLoading && (
              <p className="settings-note" role="status">Checking provider health…</p>
            )}
            {providersError && (
              <p className="settings-note state-error" role="alert">{providersError}</p>
            )}
            {!providersLoading && !providersError && providers.length === 0 && (
              <p className="settings-note">No providers are registered.</p>
            )}
            {providers.map((provider) => {
              const searched = searchedProviders(providers, excludedFromSearch);
              const inSearch = searched.some((entry) => entry.id === provider.id);
              // The last provider in search stays on: search needs somewhere to look.
              const onlyOne = inSearch && searched.length === 1;
              return (
              <div className="settings-row" key={provider.id}>
                <div className="settings-row-copy">
                  <h3>{provider.name}</h3>
                  <p>
                    <span className={`provider-health-state is-${provider.status}`}>
                      {healthLabel(provider.status)}
                    </span>
                    {provider.consecutiveFailures > 0
                      ? ` · ${provider.consecutiveFailures} consecutive ${provider.consecutiveFailures === 1 ? "failure" : "failures"}`
                      : ""}
                  </p>
                  {(provider.lastSuccessAt !== null || provider.lastFailureAt !== null || provider.circuitOpenUntil !== null) && (
                    // Folded so five providers still fit on one screen; an
                    // error stays visible below.
                    <details className="provider-health-details" open={provider.status === "unavailable"}>
                      <summary>Details<Icon name="chevron-down" size={12} /></summary>
                      {provider.lastSuccessAt !== null && (
                        <p>Last successful request: {new Date(provider.lastSuccessAt).toLocaleString()}</p>
                      )}
                      {provider.lastFailureAt !== null && (
                        <p>Last failed request: {new Date(provider.lastFailureAt).toLocaleString()}</p>
                      )}
                      {provider.circuitOpenUntil !== null && (
                        <p>Circuit open until: {new Date(provider.circuitOpenUntil).toLocaleTimeString()}</p>
                      )}
                    </details>
                  )}
                  {provider.lastError && <p className="provider-health-error">{provider.lastError}</p>}
                </div>
                <button
                  className="settings-switch"
                  type="button"
                  role="switch"
                  aria-label={`Search ${provider.name}`}
                  title={onlyOne ? "Search needs at least one provider" : `Include ${provider.name} in search`}
                  aria-checked={inSearch}
                  disabled={onlyOne}
                  onClick={() => setExcludedSearchProviders(
                    withProviderSearched(providers, excludedFromSearch, provider.id, !inSearch),
                  )}
                >
                  <ToggleSwitch on={inSearch} />
                </button>
              </div>
              );
            })}
          </div>
        </div>
      </section>

      {IS_DESKTOP && (
        <section className="settings-section" aria-labelledby="settings-data-title">
          <div className="settings-section-heading">
            <div>
              <h2 id="settings-data-title">Data</h2>
              <p>Library, progress and preferences of this profile.</p>
            </div>
          </div>

          <div className="settings-card settings-card-data">
            <div className="settings-card-content" aria-busy={busy}>
              <div className="settings-row">
                <div className="settings-row-copy">
                  <h3>Backup file</h3>
                  <p>A JSON file without passwords or pictures.</p>
                </div>
                <div className="settings-actions">
                  <button className="settings-action" type="button" disabled={busy} onClick={exportBackup}>
                    Export
                  </button>
                  <button className="settings-action" type="button" disabled={busy} onClick={chooseBackup}>
                    Import
                  </button>
                </div>
              </div>

              {pendingBackup && pendingSummary && (
                <div role="group" aria-label="Review backup import">
                  <div className="settings-row">
                    <div className="settings-row-copy">
                      <h3>Backup contents</h3>
                      <p>
                        This backup has {pendingSummary.favorites} favorites, {pendingSummary.watchlist} watchlist
                        titles and {pendingSummary.progress} watch entries.
                      </p>
                    </div>
                  </div>
                  {(pendingBackup.importReport.skippedLibrary > 0 ||
                    pendingBackup.importReport.skippedProgress > 0) && (
                    <p className="settings-note state-warning" role="status">
                      <span className="settings-note-mark" aria-hidden="true"><Icon name="warning" size={14} /></span>
                      <span>
                        Invalid records will be skipped: {pendingBackup.importReport.skippedLibrary} saved-title
                        and {pendingBackup.importReport.skippedProgress} watch-progress entries.
                      </span>
                    </p>
                  )}
                  <div className="settings-row">
                    <div className="settings-row-copy">
                      <h3>Import mode</h3>
                      <p>{policy === "merge" ? "Keeps both, with the furthest progress." : "Uses only the backup."}</p>
                    </div>
                    <div className="settings-actions" role="group" aria-label="Import mode">
                      <button className="settings-action" type="button" aria-pressed={policy === "merge"} onClick={() => setPolicy("merge")}>Merge</button>
                      <button className="settings-action" type="button" aria-pressed={policy === "replace"} onClick={() => setPolicy("replace")}>Replace</button>
                    </div>
                  </div>
                  <div className="settings-row account-row-end">
                    <div className="settings-actions">
                      <button className="settings-action" type="button" disabled={busy} onClick={() => setPendingBackup(null)}>Cancel</button>
                      <button className="primary settings-primary" type="button" disabled={busy} onClick={confirmImport}>Import backup</button>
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
            {notice && (
              <p className="settings-note state-success" role="status">
                <span className="settings-note-mark" aria-hidden="true"><Icon name="check" size={14} /></span>
                <span>{notice}</span>
              </p>
            )}
            {problem && (
              <p className="settings-note state-error" role="alert">
                <span className="settings-note-mark" aria-hidden="true"><Icon name="warning" size={14} /></span>
                <span>{problem}</span>
              </p>
            )}
          </div>
        </section>
      )}

      <section className="settings-section" aria-labelledby="settings-updates-title">
        <div className="settings-section-heading">
          <h2 id="settings-updates-title">Updates</h2>
        </div>

        <div className="settings-card">
          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Version {appVersion}</h3>
              <p>
                {newVersion
                  ? `Version ${newVersion.version} is available.`
                  : IS_DESKTOP
                  ? "Updates install in place."
                  : IS_IOS
                    ? "Updates download as an IPA for your sideloading app."
                    : "Updates download as an APK."}
              </p>
            </div>
            <div className="settings-actions">
              <button className="settings-action" type="button" onClick={() => setUpdatesOpen(true)}>
                {newVersion ? "Show update" : "Check for updates"}
              </button>
            </div>
          </div>
        </div>
      </section>

      {updatesOpen && <UpdateWindow onClose={() => setUpdatesOpen(false)} />}
    </section>
  );
}
