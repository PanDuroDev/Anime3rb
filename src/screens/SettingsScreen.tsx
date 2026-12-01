import { useState } from "react";
import { readAutoNextPreference, writeAutoNextPreference } from "../lib/auto-next";

export default function SettingsScreen() {
  const [autoNext, setAutoNext] = useState(readAutoNextPreference);

  const toggleAutoNext = () => {
    const enabled = !autoNext;
    setAutoNext(enabled);
    writeAutoNextPreference(enabled);
  };

  return (
    <section className="settings-page" aria-labelledby="settings-title">
      <header className="settings-intro">
        <p className="settings-eyebrow">Preferences</p>
        <h1 id="settings-title">Settings</h1>
        <p>Manage how Anime3rb behaves during playback.</p>
      </header>

      <section className="settings-section" aria-labelledby="settings-playback-title">
        <div className="settings-section-heading">
          <div>
            <h2 id="settings-playback-title">Playback</h2>
            <p>Choose which playback actions happen automatically.</p>
          </div>
        </div>

        <div className="settings-card">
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
