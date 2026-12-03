import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Icon } from "./Icon";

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
        <Icon name="close" size={9} />
      </button>
      <button
        type="button"
        className="window-control is-minimize"
        aria-label="Minimize"
        onClick={() => run("minimize")}
      >
        <Icon name="minimize" size={9} />
      </button>
      {maximize && (
        <button
          type="button"
          className="window-control is-maximize"
          aria-label="Maximize"
          onClick={() => run("toggleMaximize")}
        >
          <Icon name="fullscreen" size={9} />
        </button>
      )}
    </div>
  );
}
