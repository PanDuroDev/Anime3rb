import { useCallback, useEffect, useRef, useState } from "react";
import { DownloadProgress, findUpdate, formatBytes, PendingUpdate } from "../lib/update";
import { Icon } from "./Icon";
import { exits } from "../lib/motion";

type Phase = "checking" | "current" | "available" | "error";

type UpdateWindowProps = {
  onClose: () => void;
};

export default function UpdateWindow({ onClose }: UpdateWindowProps) {
  const [phase, setPhase] = useState<Phase>("checking");
  const [update, setUpdate] = useState<PendingUpdate | null>(null);
  const [checkError, setCheckError] = useState("");
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [installError, setInstallError] = useState("");
  const [notice, setNotice] = useState("");
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);

  const scan = useCallback(async () => {
    setPhase("checking");
    setUpdate(null);
    setCheckError("");
    setProgress(null);
    setInstallError("");
    setNotice("");
    try {
      const found = await findUpdate();
      if (found) {
        setUpdate(found);
        setPhase("available");
      } else {
        setPhase("current");
      }
    } catch (cause) {
      setCheckError(cause instanceof Error ? cause.message : String(cause));
      setPhase("error");
    }
  }, []);

  useEffect(() => {
    void scan();
  }, [scan]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => previous?.focus();
  }, []);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        "button:not(:disabled), [tabindex='0']",
      );
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose]);

  const install = async () => {
    if (!update) return;
    setBusy(true);
    setInstallError("");
    setProgress(null);
    setNotice("");
    try {
      await update.install(setProgress);
      setProgress(null);
      setBusy(false);
      setNotice(
        update.external
          ? (/iPhone|iPad|iPod/i.test(navigator.userAgent)
            ? "The new IPA opened in your browser. Install it with your sideloading app."
            : "The download opened in your browser. Android will ask you to confirm the installation.")
          : "The installer is starting. Kurogane restarts when it finishes.",
      );
    } catch (cause) {
      setInstallError(cause instanceof Error ? cause.message : String(cause));
      setProgress(null);
      setBusy(false);
    }
  };

  const percentage = progress?.finished
    ? 100
    : progress?.totalBytes && progress.totalBytes > 0
      ? Math.min(99, Math.floor((progress.downloadedBytes / progress.totalBytes) * 100))
      : null;

  return (
    <div
      ref={exits.dialog}
      className="update-window-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="update-window"
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-window-title"
        aria-busy={busy}
      >
        <header className="update-window-head">
          <div>
            <p className="update-window-eyebrow">Kurogane updater</p>
            <h2 id="update-window-title">Updates</h2>
          </div>
          <button
            ref={closeRef}
            className="update-window-close"
            type="button"
            aria-label="Close updates"
            onClick={onClose}
            disabled={busy}
          >
            <Icon name="close" size={16} />
          </button>
        </header>

        <div className="update-window-body">
          {phase === "checking" && (
            <p className="update-window-status" role="status" aria-live="polite">
              <span className="update-window-spinner" aria-hidden="true" />
              Checking for updates…
            </p>
          )}

          {phase === "current" && (
            <>
              <p className="update-window-status" role="status" aria-live="polite">
                <span className="update-window-mark" aria-hidden="true">
                  <Icon name="check" size={16} />
                </span>
                You're up to date.
              </p>
              <div className="update-window-actions">
                <button className="update-later" type="button" onClick={() => void scan()}>
                  Check again
                </button>
                <button className="update-install" type="button" onClick={onClose}>
                  Close
                </button>
              </div>
            </>
          )}

          {phase === "error" && (
            <>
              <p className="update-window-status is-error state-error" role="alert">
                <span className="update-window-mark" aria-hidden="true">
                  <Icon name="warning" size={16} />
                </span>
                <span>{checkError || "The update check failed."}</span>
              </p>
              <div className="update-window-actions">
                <button className="update-install" type="button" onClick={() => void scan()}>
                  Try again
                </button>
                <button className="update-later" type="button" onClick={onClose}>
                  Close
                </button>
              </div>
            </>
          )}

          {phase === "available" && update && (
            <>
              <div className="update-window-versions">
                <strong>v{update.version}</strong>
                <span>
                  installed v{update.currentVersion}
                  {typeof update.size === "number" && update.size > 0
                    ? ` · ${formatBytes(update.size)} download`
                    : ""}
                </span>
              </div>

              {update.notes && (
                <div className="update-window-notes" role="region" aria-label="Release notes" tabIndex={0}>
                  {update.notes}
                </div>
              )}

              {!update.notes && (
                <p className="update-window-copy">
                  {update.external
                    ? "A new version is ready to download."
                    : "A new version is ready to install."}
                </p>
              )}

              {installError && (
                <p className="update-window-status is-error state-error" role="alert">
                  <span className="update-window-mark" aria-hidden="true">
                    <Icon name="warning" size={16} />
                  </span>
                  <span>{installError}</span>
                </p>
              )}

              {notice && (
                <p className="update-window-status" role="status" aria-live="polite">
                  <span className="update-window-mark" aria-hidden="true">
                    <Icon name="check" size={16} />
                  </span>
                  <span>{notice}</span>
                </p>
              )}

              {busy && progress && !update.external && (
                <div className="update-progress">
                  <div
                    className={`update-progress-track${percentage === null ? " is-indeterminate" : ""}`}
                    role="progressbar"
                    aria-label="Update download progress"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percentage ?? undefined}
                  >
                    <i style={percentage === null ? undefined : { width: `${percentage}%` }} />
                  </div>
                  <span className="update-progress-label">
                    {percentage === null
                      ? `${formatBytes(progress.downloadedBytes)} downloaded`
                      : `${percentage}% · ${formatBytes(progress.downloadedBytes)} / ${formatBytes(progress.totalBytes ?? progress.downloadedBytes)}`}
                  </span>
                </div>
              )}

              <div className="update-window-actions">
                <button className="update-install" type="button" onClick={install} disabled={busy}>
                  {busy
                    ? percentage === null
                      ? "Downloading…"
                      : `${percentage}%`
                    : installError
                      ? "Retry"
                      : update.external
                        ? "Download APK"
                        : "Update now"}
                </button>
                <button className="update-later" type="button" onClick={onClose} disabled={busy}>
                  Later
                </button>
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
