import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Icon } from "../components/Icon";
import { WindowControls } from "../components/WindowControls";
import {
  closeInstaller,
  installApp,
  installerInfo,
  pickInstallDir,
  uninstallApp,
  type InstallProgress,
  type InstallerMode,
} from "../lib/installer";

type InstallerScreenProps = {
  mode: Exclude<InstallerMode, "app">;
};

const isSetup = (mode: InstallerScreenProps["mode"]) => mode === "setup";

export default function InstallerScreen({ mode }: InstallerScreenProps) {
  const setup = isSetup(mode);
  const [version, setVersion] = useState("");
  const [dir, setDir] = useState("");
  const [desktopShortcut, setDesktopShortcut] = useState(true);
  const [launch, setLaunch] = useState(true);
  const [removeData, setRemoveData] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [progress, setProgress] = useState<InstallProgress | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void installerInfo().then((info) => {
      if (!active || !info) return;
      setVersion(info.version);
      setDir(info.defaultDir);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<InstallProgress>("installer-progress", (event) => {
      setProgress(event.payload);
    }).then((stop) => {
      if (active) unlisten = stop;
      else stop();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const close = useCallback(() => {
    void closeInstaller();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) close();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, close]);

  const browse = async () => {
    try {
      const picked = await pickInstallDir(dir);
      if (picked) setDir(picked);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const start = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    setProgress(null);
    try {
      if (setup) {
        await installApp({ dir, desktopShortcut, launch });
      } else {
        await uninstallApp(removeData);
      }
      setDone(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const percent = progress ? Math.max(0, Math.min(100, progress.percent)) : 0;
  const title = setup ? "Setup" : "Uninstall";

  return (
    <div className="installer">
      <header className="installer-titlebar" data-tauri-drag-region>
        <WindowControls maximize={false} onClose={() => { if (!busy) close(); }} />
        <span className="installer-brand" data-tauri-drag-region>
          <span className="brand-dot">
            <Icon name="play" size={12} />
          </span>
          <span className="brand-name">
            Anime<b>3rb</b>
          </span>
        </span>
        <span className="installer-titlebar-label">{title}</span>
      </header>

      {done ? (
        <main className="installer-done" role="status">
          <span className="installer-mark" aria-hidden="true">
            ✓
          </span>
          <h1>{setup ? "Anime3rb is installed." : "Anime3rb was removed."}</h1>
          <p className="installer-copy">
            {setup
              ? "Your shortcuts are ready. The app opens on launch."
              : removeData
                ? "The app, its shortcuts and your watch data are gone."
                : "The app and its shortcuts are gone. Your watch history is still on this PC."}
          </p>
          <div className="installer-actions">
            <button className="update-install" type="button" onClick={close}>
              Close
            </button>
          </div>
        </main>
      ) : (
        <main className="installer-body">
          <p className="installer-eyebrow">Anime3rb {setup ? "setup" : "uninstall"}</p>
          <h1>{setup ? "Install Anime3rb" : "Remove Anime3rb"}</h1>
          <p className="installer-copy">
            {setup
              ? `Version ${version || "…"} installs for your Windows account. No admin rights needed.`
              : "This removes the app, its shortcuts and its Windows registration. Your watch history stays unless you delete it below."}
          </p>

          {setup ? (
            <>
              <label className="installer-field">
                <span>Install folder</span>
                <span className="installer-dir">
                  <input
                    value={dir}
                    onChange={(event) => setDir(event.target.value)}
                    disabled={busy}
                    spellCheck={false}
                    aria-label="Install folder"
                  />
                  <button type="button" onClick={() => void browse()} disabled={busy}>
                    Browse
                  </button>
                </span>
              </label>

              <label className="installer-check">
                <input
                  type="checkbox"
                  checked={desktopShortcut}
                  onChange={(event) => setDesktopShortcut(event.target.checked)}
                  disabled={busy}
                />
                <span>Create a desktop shortcut</span>
              </label>

              <label className="installer-check">
                <input
                  type="checkbox"
                  checked={launch}
                  onChange={(event) => setLaunch(event.target.checked)}
                  disabled={busy}
                />
                <span>Launch Anime3rb after setup</span>
              </label>
            </>
          ) : (
            <label className="installer-check">
              <input
                type="checkbox"
                checked={removeData}
                onChange={(event) => setRemoveData(event.target.checked)}
                disabled={busy}
              />
              <span>Also delete watch history and settings</span>
            </label>
          )}

          {error && (
            <p className="installer-status state-error" role="alert">
              <span aria-hidden="true">! </span>
              {error}
            </p>
          )}

          {busy && (
            <div className="update-progress">
              <div
                className="update-progress-track"
                role="progressbar"
                aria-label="Installer progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
              >
                <i style={{ width: `${percent}%` }} />
              </div>
              <span className="update-progress-label" aria-live="polite">
                {progress?.label ?? "Starting…"} {percent}%
              </span>
            </div>
          )}

          <div className="installer-actions">
            <button
              className={setup ? "update-install" : "update-install is-destructive"}
              type="button"
              onClick={() => void start()}
              disabled={busy || (setup && !dir.trim())}
            >
              {busy
                ? setup
                  ? "Installing…"
                  : "Removing…"
                : setup
                  ? "Install"
                  : "Remove Anime3rb"}
            </button>
            <button className="update-later" type="button" onClick={close} disabled={busy}>
              Cancel
            </button>
          </div>
        </main>
      )}
    </div>
  );
}
