import { useState } from "react";
import { readAmbientPreference, writeAmbientPreference } from "../lib/ambient";
import { readAutoNextPreference, writeAutoNextPreference } from "../lib/auto-next";
import type { ResolvedTheme, ThemePreference } from "../lib/preferences";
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
};

const THEME_OPTIONS: Array<{ value: ThemePreference; title: string; description: string }> = [
  { value: "light", title: "Light", description: "Use a bright appearance throughout the app." },
  { value: "dark", title: "Dark", description: "Keep the existing dark appearance." },
  { value: "system", title: "System", description: "Follow the appearance selected by your device." },
];

export default function SettingsScreen({
  themePreference,
  resolvedTheme,
  onThemePreferenceChange,
}: SettingsScreenProps) {
  const [cinematicLight, setCinematicLight] = useState(readAmbientPreference);
  const [autoNext, setAutoNext] = useState(readAutoNextPreference);
  const [autoSkipOpening, setAutoSkipOpening] = useState(readAutoSkipOpeningPreference);
  const [autoSkipEnding, setAutoSkipEnding] = useState(readAutoSkipEndingPreference);
  const currentAppearance = resolvedTheme === "dark" ? "Dark" : "Light";

  const toggleCinematicLight = () => {
    const next = !cinematicLight;
    setCinematicLight(next);
    writeAmbientPreference(next);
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

        <div className="theme-options" role="group" aria-label="Theme">
          {THEME_OPTIONS.map((option) => (
            <button
              key={option.value}
              className="theme-option"
              type="button"
              aria-pressed={themePreference === option.value}
              onClick={() => onThemePreferenceChange(option.value)}
            >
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
              <p>Adds a soft, video-matched ambient glow around the player on desktop.</p>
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
    </section>
  );
}
