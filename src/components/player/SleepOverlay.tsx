import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { closeApp } from "../../lib/close-app";
import { hasRunningEpisodeDownload } from "../../lib/episode-downloads";
import { hasRunningDownload } from "../../lib/music-downloads";
import { IS_IOS } from "../../lib/platform";
import {
  allowOneMoreEpisode,
  noteAwake,
  snoozeSleep,
  stayAwake,
  turnOffForSleep,
  useSleep,
  wakeFromSleep,
} from "../../lib/sleep-mode";
import { Icon } from "../../ui/Icon";

const DIM_BRIGHTNESS = 0.05;
const DARK_BRIGHTNESS = 0.01;
/** Time for the paused player to save its place. */
const CLOSE_DELAY_MS = 800;
/** A phone that never turns its screen off is closed after this long. */
const DARK_LIMIT_MS = 10 * 60_000;

const downloading = () => hasRunningEpisodeDownload() || hasRunningDownload();

/** Theater mode fills the screen with the whole page, so the page's body is fine. */
const fullscreenHost = (): Element => {
  const element = document.fullscreenElement;
  return element && element !== document.documentElement ? element : document.body;
};

/** The question, the black screen after it, and the phone's own brightness. */
export default function SleepOverlay() {
  const { active, dim, warning, dark, episodes } = useSleep();
  const [host, setHost] = useState(fullscreenHost);
  const dialog = useRef<HTMLElement>(null);

  // Only what is inside the full-screen element can be seen.
  useEffect(() => {
    const follow = () => setHost(fullscreenHost());
    document.addEventListener("fullscreenchange", follow);
    return () => document.removeEventListener("fullscreenchange", follow);
  }, []);

  useEffect(() => {
    const android = window.Anime3rbAndroid;
    if (dark) android?.setPlayerScreenBrightness?.(DARK_BRIGHTNESS);
    else if (active && dim) android?.setPlayerScreenBrightness?.(DIM_BRIGHTNESS);
    else return;
    return () => android?.clearPlayerScreenBrightness?.();
  }, [active, dim, dark]);

  useEffect(() => {
    if (!active) return;
    window.addEventListener("pointerdown", noteAwake, true);
    window.addEventListener("keydown", noteAwake, true);
    return () => {
      window.removeEventListener("pointerdown", noteAwake, true);
      window.removeEventListener("keydown", noteAwake, true);
    };
  }, [active]);

  // A phone closes when its own screen goes off, so closing lights nothing up.
  // A computer closes at once. Neither breaks off a download.
  useEffect(() => {
    if (!dark || IS_IOS) return;
    const close = () => {
      if (!downloading()) void closeApp().catch((error: unknown) => console.error("Unable to close for Sleep mode.", error));
    };
    if (!window.Anime3rbAndroid) {
      const first = window.setTimeout(close, CLOSE_DELAY_MS);
      const again = window.setInterval(close, 5000);
      return () => {
        window.clearTimeout(first);
        window.clearInterval(again);
      };
    }
    const onHidden = () => { if (document.hidden) close(); };
    document.addEventListener("visibilitychange", onHidden);
    const limit = window.setTimeout(close, DARK_LIMIT_MS);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.clearTimeout(limit);
    };
  }, [dark]);

  useEffect(() => {
    if (!dark) return;
    window.addEventListener("keydown", wakeFromSleep);
    return () => window.removeEventListener("keydown", wakeFromSleep);
  }, [dark]);

  const asking = warning !== null;
  useEffect(() => {
    if (!asking) return;
    const before = document.activeElement;
    dialog.current?.querySelector("button")?.focus();
    return () => { if (before instanceof HTMLElement && before.isConnected) before.focus(); };
  }, [asking, host]);

  if (dark) {
    return createPortal(
      <button className="sleep-dark" type="button" aria-label="Sleep mode stopped playback. Tap to return." onClick={wakeFromSleep} />,
      host,
    );
  }
  if (!warning) return null;

  return createPortal(
    <div className="sleep-backdrop">
      <section
        ref={dialog}
        className="sleep-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="sleep-title"
        aria-describedby="sleep-text"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key !== "Tab") return;
          const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
          const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
          event.preventDefault();
          buttons[(at + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
        }}
      >
        <Icon name="moon" size={26} />
        <h2 id="sleep-title">Still awake?</h2>
        <p id="sleep-text">
          {warning.reason === "limit"
            ? `You've watched ${episodes} ${episodes === 1 ? "episode" : "episodes"} tonight.`
            : "Nothing is playing any more."}
        </p>
        <p className="sleep-count" role="timer">Turning off in {warning.secondsLeft} s</p>
        <div className="sleep-actions">
          {warning.reason === "limit" ? (
            <>
              <button type="button" className="is-main" onClick={allowOneMoreEpisode}>One more episode</button>
              <button type="button" onClick={snoozeSleep}>10 more minutes</button>
            </>
          ) : (
            <button type="button" className="is-main" onClick={stayAwake}>I'm still here</button>
          )}
          <button type="button" onClick={turnOffForSleep}>Turn off now</button>
        </div>
      </section>
    </div>,
    host,
  );
}
