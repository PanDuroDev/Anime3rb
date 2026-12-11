import { useEffect, useState } from "react";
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
  const [maximized, setMaximized] = useState(false);
  const [focused, setFocused] = useState(true);

  useEffect(() => {
    if (!isTauri()) return;
    const appWindow = getCurrentWindow();
    if (typeof appWindow.isFocused !== "function" || typeof appWindow.onFocusChanged !== "function") return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void appWindow.isFocused()
      .then((value) => { if (active) setFocused(value); })
      .catch(() => {});
    void appWindow.onFocusChanged(({ payload }) => {
      if (active) setFocused(payload);
    }).then((stop) => {
      if (active) unlisten = stop;
      else stop();
    }).catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!maximize || !isTauri()) return;
    const appWindow = getCurrentWindow();
    let active = true;
    let unlisten: (() => void) | undefined;
    const sync = () => {
      void appWindow.isMaximized()
        .then((value) => { if (active) setMaximized(value); })
        .catch(() => {});
    };
    sync();
    void appWindow.onResized(sync).then((stop) => {
      if (active) unlisten = stop;
      else stop();
    }).catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, [maximize]);

  return (
    <div className={`window-controls${focused ? "" : " is-inactive"}`}>
      <button
        type="button"
        className="window-control is-close"
        aria-label="Close"
        onClick={() => (onClose ? onClose() : run("close"))}
      >
        <Icon name="close" size={11} />
      </button>
      <button
        type="button"
        className="window-control is-minimize"
        aria-label="Minimize"
        onClick={() => run("minimize")}
      >
        <Icon name="minimize" size={11} />
      </button>
      {maximize && (
        <button
          type="button"
          className="window-control is-maximize"
          aria-label={maximized ? "Restore" : "Maximize"}
          onClick={() => run("toggleMaximize")}
        >
          <Icon name={maximized ? "fullscreen-exit" : "fullscreen"} size={11} />
        </button>
      )}
    </div>
  );
}
