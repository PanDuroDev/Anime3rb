import { useEffect, useState, type ChangeEvent } from "react";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { version as appVersion } from "../../package.json";
import UpdateWindow from "../components/UpdateWindow";
import { Icon } from "../components/Icon";
import {
  readAmbientPreference,
  readDesktopHaloPreference,
  IS_DESKTOP,
  writeAmbientPreference,
  writeDesktopHaloPreference,
} from "../lib/ambient";
import { readAutoNextPreference, writeAutoNextPreference } from "../lib/auto-next";
import { IS_IOS, IS_WINDOWS } from "../lib/platform";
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
import { getAccountStorage } from "../lib/accounts";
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

const THEME_OPTIONS: Array<{ value: ThemePreference; title: string; description: string }> = [
  { value: "light", title: "Light", description: "" },
  { value: "dark", title: "Dark", description: "" },
  { value: "system", title: "System", description: "Matches your device" },
];

export default function SettingsScreen({
  themePreference,
  resolvedTheme,
  onThemePreferenceChange,
  onOpenAccount,
}: SettingsScreenProps) {
  const [cinematicLight, setCinematicLight] = useState(readAmbientPreference);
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
  const [providers, setProviders] = useState<ProviderHealth[]>([]);
  const [providersLoading, setProvidersLoading] = useState(true);
  const [providersError, setProvidersError] = useState<string | null>(null);
  const [selectedProvider, setSelectedProviderId] = useState(getSelectedProvider);
  const [excludedFromSearch, setExcludedFromSearch] = useState(getExcludedSearchProviders);
  const [backgroundUrl, setBackgroundUrl] = useState<string | null>(null);
  const [backgroundRevision, setBackgroundRevision] = useState(0);
  const [backgroundError, setBackgroundError] = useState("");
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

      <section className="settings-section" aria-labelledby="settings-appearance-title">
        <div className="settings-section-heading">
          <div>
            <h2 id="settings-appearance-title">Appearance</h2>
          </div>
        </div>

        <div className="settings-card settings-appearance-card">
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
                {option.description && <span className="theme-option-description">{option.description}</span>}
              </button>
            ))}
          </div>
          {themePreference === "system" && (
            <p className="settings-current" aria-live="polite">Using {currentAppearance} mode.</p>
          )}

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

      <section className="settings-section" aria-labelledby="settings-providers-title">
        <div className="settings-section-heading">
          <div>
            <h2 id="settings-providers-title">Providers</h2>
          </div>
          <div className="settings-actions">
            <button
              className="settings-action"
              type="button"
              disabled={providersLoading}
              onClick={refreshProviderHealth}
            >
              Refresh
            </button>
          </div>
        </div>

        <div className="settings-card">
          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Content provider</h3>
              <p>Used for home and browse, and opened first when a search finds a title on several providers.</p>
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
                    <span className={`provider-health-state status-badge is-${provider.status}${provider.status === "healthy" ? " state-success" : provider.status === "degraded" ? " state-warning" : provider.status === "unavailable" ? " state-error" : ""}`}>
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
                      <summary>Details</summary>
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

      <section className="settings-section" aria-labelledby="settings-playback-title">
        <div className="settings-section-heading">
          <div>
            <h2 id="settings-playback-title">Playback</h2>
          </div>
        </div>

        <div className="settings-card">
          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Cinematic light</h3>
              <p>A soft glow that matches the video.</p>
            </div>
            <button
              className="settings-switch"
              type="button"
              role="switch"
              aria-label="Cinematic light"
              aria-checked={cinematicLight}
              onClick={toggleCinematicLight}
            >
              <ToggleSwitch on={cinematicLight} />
            </button>
          </div>
          {IS_DESKTOP && IS_WINDOWS && (
            <div className="settings-row">
              <div className="settings-row-copy">
                <h3>Desktop window halo</h3>
                <p>Extends the glow outside the window.</p>
              </div>
              <button
                className="settings-switch"
                type="button"
                role="switch"
                aria-label="Desktop window halo"
                aria-checked={desktopHalo}
                onClick={toggleDesktopHalo}
              >
                <ToggleSwitch on={desktopHalo} />
              </button>
            </div>
          )}
          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Auto-skip openings</h3>
              <p>Skips known openings.</p>
            </div>
            <button
              className="settings-switch"
              type="button"
              role="switch"
              aria-label="Auto-skip openings"
              aria-checked={autoSkipOpening}
              onClick={toggleAutoSkipOpening}
            >
              <ToggleSwitch on={autoSkipOpening} />
            </button>
          </div>
          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Auto-skip endings</h3>
              <p>Skips known endings.</p>
            </div>
            <button
              className="settings-switch"
              type="button"
              role="switch"
              aria-label="Auto-skip endings"
              aria-checked={autoSkipEnding}
              onClick={toggleAutoSkipEnding}
            >
              <ToggleSwitch on={autoSkipEnding} />
            </button>
          </div>
          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Auto-play next episode</h3>
              <p>Plays the next episode when one ends.</p>
            </div>
            <button
              className="settings-switch"
              type="button"
              role="switch"
              aria-label="Auto-play next episode"
              aria-checked={autoNext}
              onClick={toggleAutoNext}
            >
              <ToggleSwitch on={autoNext} />
            </button>
          </div>
        </div>
      </section>
      <section className="settings-section" aria-labelledby="settings-content-visibility-title">
        <div className="settings-section-heading">
          <div>
            <h2 id="settings-content-visibility-title">Content visibility</h2>
          </div>
        </div>
        <div className="settings-card">
          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Hide adult content</h3>
              <p>Hides titles rated adult by their source.</p>
            </div>
            <button
              className="settings-switch"
              type="button"
              role="switch"
              aria-label="Hide adult content"
              aria-checked={hideAdultContent}
              onClick={toggleHideAdultContent}
            >
              <ToggleSwitch on={hideAdultContent} />
            </button>
          </div>
        </div>
      </section>

      {onOpenAccount && (
        <section className="settings-section" aria-labelledby="settings-account-title">
          <div className="settings-section-heading">
            <div>
              <h2 id="settings-account-title">Account</h2>
            </div>
          </div>
          <div className="settings-card">
            <div className="settings-row">
              <div className="settings-row-copy">
                <h3>Local profiles</h3>
                <p>Profiles, picture, sign out.</p>
              </div>
              <div className="settings-actions">
                <button className="settings-action" type="button" onClick={onOpenAccount}>Manage account</button>
              </div>
            </div>
          </div>
        </section>
      )}

      <section className="settings-section" aria-labelledby="settings-updates-title">
        <div className="settings-section-heading">
          <div>
            <h2 id="settings-updates-title">Updates</h2>
          </div>
        </div>

        <div className="settings-card">
          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Version {appVersion}</h3>
              <p>
                {IS_DESKTOP
                  ? "Updates install in place."
                  : IS_IOS
                    ? "Updates download as an IPA for your sideloading app."
                    : "Updates download as an APK."}
              </p>
            </div>
            <div className="settings-actions">
              <button className="settings-action" type="button" onClick={() => setUpdatesOpen(true)}>
                Check for updates
              </button>
            </div>
          </div>
        </div>
      </section>

      {updatesOpen && <UpdateWindow onClose={() => setUpdatesOpen(false)} />}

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
                <details className="settings-import" open>
                  <summary className="settings-import-trigger">
                    Review backup import
                    <span className="settings-import-chevron" aria-hidden="true"><Icon name="chevron-down" size={16} /></span>
                  </summary>
                  <div className="settings-import-summary">
                    <strong>Backup contents</strong>
                    <p>
                      This backup has {pendingSummary.favorites} favorites, {pendingSummary.watchlist} watchlist
                      titles and {pendingSummary.progress} watch entries.
                    </p>
                  </div>
                  {(pendingBackup.importReport.skippedLibrary > 0 ||
                    pendingBackup.importReport.skippedProgress > 0) && (
                    <p className="settings-note state-warning" role="status">
                      <span className="settings-note-mark" aria-hidden="true">!</span>
                      <span>
                        Invalid records will be skipped: {pendingBackup.importReport.skippedLibrary} saved-title
                        and {pendingBackup.importReport.skippedProgress} watch-progress entries.
                      </span>
                    </p>
                  )}
                  <div className="settings-import-choices" role="group" aria-label="Import mode">
                    <button
                      className="settings-action"
                      type="button"
                      aria-pressed={policy === "merge"}
                      onClick={() => setPolicy("merge")}
                    >
                      Merge
                    </button>
                    <button
                      className="settings-action"
                      type="button"
                      aria-pressed={policy === "replace"}
                      onClick={() => setPolicy("replace")}
                    >
                      Replace
                    </button>
                  </div>
                  <p>
                    {policy === "merge"
                      ? "Keeps both, with the furthest progress."
                      : "Uses only the backup."}
                  </p>
                  <div className="settings-actions">
                    <button className="settings-action" type="button" disabled={busy} onClick={confirmImport}>
                      Import backup
                    </button>
                    <button
                      className="settings-action"
                      type="button"
                      disabled={busy}
                      onClick={() => setPendingBackup(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </details>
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
                <span className="settings-note-mark" aria-hidden="true">!</span>
                <span>{problem}</span>
              </p>
            )}
          </div>
        </section>
      )}
    </section>
  );
}
