import { useEffect, useState, type ChangeEvent } from "react";
import { version as appVersion } from "../../package.json";
import UpdateWindow from "../components/UpdateWindow";
import {
  readAmbientPreference,
  readDesktopHaloPreference,
  IS_DESKTOP,
  writeAmbientPreference,
  writeDesktopHaloPreference,
} from "../lib/ambient";
import { readAutoNextPreference, writeAutoNextPreference } from "../lib/auto-next";
import { providerHealth, readProgress } from "../lib/api";
import type { ProviderHealth } from "../lib/providers";
import { getSelectedProvider, setSelectedProvider, subscribeProvider } from "../lib/provider-selection";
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
  { value: "light", title: "Light", description: "Use a bright appearance throughout the app." },
  { value: "dark", title: "Dark", description: "Keep the existing dark appearance." },
  { value: "system", title: "System", description: "Follow the appearance selected by your device." },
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
    () => subscribeProvider(() => setSelectedProviderId(getSelectedProvider())),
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
        <p className="settings-eyebrow">Personalize your app</p>
        <h1 id="settings-title">Settings</h1>
        <p>Manage the preferences that change how Anime3rb behaves.</p>
      </header>

      <section className="settings-section" aria-labelledby="settings-appearance-title">
        <div className="settings-section-heading">
          <div>
            <h2 id="settings-appearance-title">Appearance</h2>
            <p>Choose how Anime3rb looks across the app.</p>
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
                <span className="theme-option-description">{option.description}</span>
              </button>
            ))}
          </div>
          <p className="settings-current" aria-live="polite">
            {themePreference === "system"
              ? `System appearance is currently using ${currentAppearance} mode.`
              : `Current appearance: ${currentAppearance} mode.`}
          </p>

          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Profile picker background</h3>
              <p>
                Shown behind the profile picker on this device. JPEG, PNG, WebP, GIF (animated included), AVIF or BMP up to 20 MB.
                A scrim keeps profile names readable.
              </p>
            </div>
            <div className="settings-actions">
              <input
                className="settings-file-input"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp"
                aria-label="Profile picker background image"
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
            <p>Availability is based on recent provider requests from this app.</p>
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
              <p>Home, search, browse and playback use the selected provider.</p>
            </div>
            <select
              className="settings-action"
              aria-label="Content provider"
              value={selectedProvider}
              onChange={(event) => setSelectedProvider(event.target.value)}
            >
              {!providers.some((provider) => provider.id === selectedProvider) && (
                <option value={selectedProvider}>{selectedProvider}</option>
              )}
              {providers.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.name}
                </option>
              ))}
            </select>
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
            {providers.map((provider) => (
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
                  {provider.lastSuccessAt !== null && (
                    <p>Last successful request: {new Date(provider.lastSuccessAt).toLocaleString()}</p>
                  )}
                  {provider.lastFailureAt !== null && (
                    <p>Last failed request: {new Date(provider.lastFailureAt).toLocaleString()}</p>
                  )}
                  {provider.lastError && <p className="provider-health-error">{provider.lastError}</p>}
                  {provider.circuitOpenUntil !== null && (
                    <p>Circuit open until: {new Date(provider.circuitOpenUntil).toLocaleTimeString()}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="settings-section" aria-labelledby="settings-playback-title">
        <div className="settings-section-heading">
          <div>
            <h2 id="settings-playback-title">Playback</h2>
            <p>Control the viewing experience.</p>
          </div>
        </div>

        <div className="settings-card">
          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Cinematic light</h3>
              <p>Spreads a soft, video-matched glow across the app behind its content while watching.</p>
            </div>
            <button
              className="settings-switch"
              type="button"
              role="switch"
              aria-label="Cinematic light"
              aria-checked={cinematicLight}
              onClick={toggleCinematicLight}
            >
              <span className={`toggle-switch${cinematicLight ? " is-on" : ""}`} aria-hidden="true">
                <span className="toggle-switch-thumb" />
              </span>
            </button>
          </div>
          {IS_DESKTOP && (
            <div className="settings-row">
              <div className="settings-row-copy">
                <h3>Desktop window halo</h3>
                <p>Shows a separate video-matched glow outside the app window.</p>
              </div>
              <button
                className="settings-switch"
                type="button"
                role="switch"
                aria-label="Desktop window halo"
                aria-checked={desktopHalo}
                onClick={toggleDesktopHalo}
              >
                <span className={`toggle-switch${desktopHalo ? " is-on" : ""}`} aria-hidden="true">
                  <span className="toggle-switch-thumb" />
                </span>
              </button>
            </div>
          )}
          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Auto Skip Opening</h3>
              <p>Automatically skip verified opening sequences. Mixed opening/story segments are left untouched.</p>
            </div>
            <button
              className="settings-switch"
              type="button"
              role="switch"
              aria-label="Auto Skip Opening"
              aria-checked={autoSkipOpening}
              onClick={toggleAutoSkipOpening}
            >
              <span className={`toggle-switch${autoSkipOpening ? " is-on" : ""}`} aria-hidden="true">
                <span className="toggle-switch-thumb" />
              </span>
            </button>
          </div>
          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Auto Skip Ending</h3>
              <p>Automatically skip verified ending sequences. Mixed ending/story segments are left untouched.</p>
            </div>
            <button
              className="settings-switch"
              type="button"
              role="switch"
              aria-label="Auto Skip Ending"
              aria-checked={autoSkipEnding}
              onClick={toggleAutoSkipEnding}
            >
              <span className={`toggle-switch${autoSkipEnding ? " is-on" : ""}`} aria-hidden="true">
                <span className="toggle-switch-thumb" />
              </span>
            </button>
          </div>
          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Auto Next</h3>
              <p>Start the next episode automatically when the current episode ends.</p>
            </div>
            <button
              className="settings-switch"
              type="button"
              role="switch"
              aria-label="Auto Next"
              aria-checked={autoNext}
              onClick={toggleAutoNext}
            >
              <span className={`toggle-switch${autoNext ? " is-on" : ""}`} aria-hidden="true">
                <span className="toggle-switch-thumb" />
              </span>
            </button>
          </div>
        </div>
      </section>
      <section className="settings-section" aria-labelledby="settings-content-visibility-title">
        <div className="settings-section-heading">
          <div>
            <h2 id="settings-content-visibility-title">Content visibility</h2>
            <p>Control the appearance of titles with explicit adult classifications.</p>
          </div>
        </div>
        <div className="settings-card">
          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Hide adult content</h3>
              <p>Hide titles explicitly labelled as adult by their source. Titles without a rating remain visible rather than being guessed.</p>
            </div>
            <button
              className="settings-switch"
              type="button"
              role="switch"
              aria-label="Hide adult content"
              aria-checked={hideAdultContent}
              onClick={toggleHideAdultContent}
            >
              <span className={`toggle-switch${hideAdultContent ? " is-on" : ""}`} aria-hidden="true">
                <span className="toggle-switch-thumb" />
              </span>
            </button>
          </div>
        </div>
      </section>

      {onOpenAccount && (
        <section className="settings-section" aria-labelledby="settings-account-title">
          <div className="settings-section-heading">
            <div>
              <h2 id="settings-account-title">Account</h2>
              <p>Manage local profiles and this device’s account data.</p>
            </div>
          </div>
          <div className="settings-card">
            <div className="settings-row">
              <div className="settings-row-copy">
                <h3>Local profiles</h3>
                <p>Switch profiles, update your avatar, sign out, or permanently delete your account and its local data.</p>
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
            <p>Check whether a newer version of Anime3rb is available.</p>
          </div>
        </div>

        <div className="settings-card">
          <div className="settings-row">
            <div className="settings-row-copy">
              <h3>Version {appVersion}</h3>
              <p>
                {IS_DESKTOP
                  ? "Windows installs the update in place. Anime3rb verifies the signature first."
                  : "Android downloads the APK that matches this device, then asks you to confirm the install."}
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
              <p>Keep a local backup of this profile’s library, watch progress and playback preferences.</p>
            </div>
          </div>

          <div className="settings-card settings-card-data">
            <div className="settings-card-content" aria-busy={busy}>
              <div className="settings-row">
                <div className="settings-row-copy">
                  <h3>Backup file</h3>
                  <p>A profile-scoped JSON file. It never includes account credentials, password hashes, profile pictures, the picker background or your downloads.</p>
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
                  <summary className="settings-import-trigger">Review backup import</summary>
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
                      ? "Merge keeps provider-aware titles and the furthest position for each playback item. Preferences come from the backup."
                      : "Replace clears the titles and progress stored now and uses only this backup."}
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
                <span className="settings-note-mark" aria-hidden="true">✓</span>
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
