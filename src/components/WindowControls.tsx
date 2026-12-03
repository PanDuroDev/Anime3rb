import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

type WindowControlsProps = {
  onClose?: () => void;
  /** Off for fixed-size installer windows. */
  maximize?: boolean;
};

function run(action: "minimize" | "toggleMaximize" | "close") {
  if (!isTauri()) return;
  void getCurrentWindow()[action]().catch(() => {});
}

/** Square macOS-style window controls; icons show on hover. */
export function WindowControls({ onClose, maximize = true }: WindowControlsProps) {
  return (
    <div className="window-controls">
      <button
        type="button"
        className="window-control is-close"
        aria-label="Close"
        onClick={() => (onClose ? onClose() : run("close"))}
      >
        <svg viewBox="0 0 16 16" width="8" height="8" aria-hidden="true">
          <path d="M4.2 2.8 2.8 4.2 6.6 8l-3.8 3.8 1.4 1.4L8 9.4l3.8 3.8 1.4-1.4L9.4 8l3.8-3.8-1.4-1.4L8 6.6z" fill="currentColor" />
        </svg>
      </button>
      <button
        type="button"
        className="window-control is-minimize"
        aria-label="Minimize"
        onClick={() => run("minimize")}
      >
        <svg viewBox="0 0 16 16" width="8" height="8" aria-hidden="true">
          <path d="M2.5 7.2h11v1.6h-11z" fill="currentColor" />
        </svg>
      </button>
      {maximize && (
        <button
          type="button"
          className="window-control is-maximize"
          aria-label="Maximize"
          onClick={() => run("toggleMaximize")}
        >
          <svg viewBox="0 0 16 16" width="8" height="8" aria-hidden="true">
            <path d="M3 3h10v10H3zm1.6 1.6v6.8h6.8V4.6z" fill="currentColor" />
          </svg>
        </button>
      )}
    </div>
  );
}
