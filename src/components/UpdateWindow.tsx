import { useEffect, useRef } from "react";
import { version as appVersion } from "../../package.json";
import appLogo from "../../src-tauri/icons/128x128.png";
import { exits } from "../lib/motion";
import { checkForUpdate, useUpdateState, viewUpdate } from "../lib/update-center";
import { Icon } from "./Icon";
import UpdatePanel from "./UpdatePanel";

type UpdateWindowProps = {
  onClose: () => void;
};

export default function UpdateWindow({ onClose }: UpdateWindowProps) {
  const { phase, error } = useUpdateState();
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const leave = viewUpdate({ window: true });
    void checkForUpdate();
    return leave;
  }, []);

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
      if (event.key === "Escape") {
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
  }, [onClose]);

  const settled = phase === "current" || phase === "check-failed";

  return (
    <div
      ref={exits.dialog}
      className="update-window-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="update-window"
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-window-title"
      >
        <button ref={closeRef} className="update-window-close" type="button" aria-label="Close updates" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>

        {phase === "idle" || phase === "checking" || settled ? (
          <div className="update-panel" data-state={phase}>
            <div className="update-head">
              <img className="update-logo" src={appLogo} alt="" width={48} height={48} />
              <div className="update-text" role="status">
                <h2 id="update-window-title">
                  {phase === "current" ? "You're up to date" : phase === "check-failed" ? "Couldn't check for updates" : "Checking for updates…"}
                </h2>
                {phase === "check-failed" ? <p>{error}</p> : <p>Anime3rb {appVersion}</p>}
              </div>
            </div>
            {settled ? (
              <div className="update-actions">
                <button className="update-later" type="button" onClick={() => void checkForUpdate()}>
                  {phase === "current" ? "Check again" : "Try again"}
                </button>
                <button className="update-install" type="button" onClick={onClose}>Done</button>
              </div>
            ) : (
              <div className="update-progress">
                <div className="update-progress-track is-indeterminate" aria-hidden="true"><i /></div>
              </div>
            )}
          </div>
        ) : (
          <UpdatePanel titleId="update-window-title" onDismiss={onClose} />
        )}
      </section>
    </div>
  );
}
