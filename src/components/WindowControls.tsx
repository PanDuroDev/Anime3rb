import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

/** macOS traffic-light glyphs, drawn on a 12px grid in dark ink. */
function Glyph({ kind }: { kind: "close" | "minimize" | "maximize" | "restore" }) {
  return (
    <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
      {kind === "close" && (
        <path d="M3.6 3.6l4.8 4.8M8.4 3.6l-4.8 4.8" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" fill="none" />
      )}
      {kind === "minimize" && (
        <path d="M2.8 6h6.4" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" fill="none" />
      )}
      {kind === "maximize" && (
        <path d="M3.3 3.3h4.3L3.3 7.6zM8.7 8.7H4.4l4.3-4.3z" fill="currentColor" />
      )}
      {kind === "restore" && (
        <path d="M5.7 5.7H1.9l3.8-3.8zM6.3 6.3h3.8L6.3 10.1z" fill="currentColor" />
      )}
    </svg>
  );
}

type WindowControlsProps = {
  onClose?: () => void;
  /** Off for fixed-size installer windows. */
  maximize?: boolean;
};

function run(action: "minimize" | "toggleMaximize" | "close") {
  if (!isTauri()) return;
  void getCurrentWindow()[action]().catch(() => {});
}

/** macOS traffic lights: 12px dots, 8px apart; glyphs show while hovered. */
export function WindowControls({ onClose, maximize = true }: WindowControlsProps) {
  const [maximized, setMaximized] = useState(false);
  const [focused, setFocused] = useState(true);

  useEffect(() => {
    // The window often gains focus a moment after the page loads, so a single
    // isFocused() read at mount can report false for a window that is active.
    // Native focus events, page focus/blur and a later re-read keep it right;
    // a change event always wins over an older isFocused() answer.
    let active = true;
    let sawEvent = false;
    const apply = (value: boolean) => { if (active) setFocused(value); };
    const onEvent = (value: boolean) => { sawEvent = true; apply(value); };
    const onWindowFocus = () => onEvent(true);
    const onWindowBlur = () => onEvent(false);
    window.addEventListener("focus", onWindowFocus);
    window.addEventListener("blur", onWindowBlur);

    let unlisten: (() => void) | undefined;
    let recheck: number | undefined;
    if (isTauri()) {
      const appWindow = getCurrentWindow();
      if (typeof appWindow.isFocused === "function" && typeof appWindow.onFocusChanged === "function") {
        const read = () => {
          void appWindow.isFocused()
            .then((value) => { if (!sawEvent) apply(value || document.hasFocus()); })
            .catch(() => {});
        };
        read();
        recheck = window.setTimeout(read, 400);
        void appWindow.onFocusChanged(({ payload }) => onEvent(payload)).then((stop) => {
          if (active) unlisten = stop;
          else stop();
        }).catch(() => {});
      }
    }
    return () => {
      active = false;
      window.removeEventListener("focus", onWindowFocus);
      window.removeEventListener("blur", onWindowBlur);
      if (recheck !== undefined) window.clearTimeout(recheck);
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
        <Glyph kind="close" />
      </button>
      <button
        type="button"
        className="window-control is-minimize"
        aria-label="Minimize"
        onClick={() => run("minimize")}
      >
        <Glyph kind="minimize" />
      </button>
      {maximize && (
        <button
          type="button"
          className="window-control is-maximize"
          aria-label={maximized ? "Restore" : "Maximize"}
          onClick={() => run("toggleMaximize")}
        >
          <Glyph kind={maximized ? "restore" : "maximize"} />
        </button>
      )}
    </div>
  );
}
