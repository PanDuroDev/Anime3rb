import { emitTo, listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import {
  ISLAND_COMMAND_EVENT,
  ISLAND_READY_EVENT,
  ISLAND_STATE_EVENT,
  type IslandCommand,
  type IslandState,
} from "../lib/island-protocol";
import { formatTime } from "../lib/music-api";
import { Icon } from "./Icon";
import { useMusicArt } from "./MusicArt";

const send = (command: IslandCommand) => void emitTo("main", ISLAND_COMMAND_EVENT, command).catch(() => {});

/** The song's time, run forward between updates while it plays. */
function useClock(state: IslandState | null): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (state?.status !== "playing") return;
    const timer = window.setInterval(() => setTick((tick) => tick + 1), 500);
    return () => window.clearInterval(timer);
  }, [state?.status]);
  if (!state) return 0;
  const running = state.status === "playing" ? (Date.now() - state.at) / 1000 : 0;
  return state.duration ? Math.min(state.position + running, state.duration) : state.position + running;
}

/**
 * The desktop Dynamic Island: a black pill at the top of the screen, outside
 * the app. Compact, it shows the artwork, the song and a level meter; hovered,
 * it opens to the controls and the song's progress.
 */
export default function MusicIsland() {
  const [state, setState] = useState<IslandState | null>(null);
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<number | undefined>(undefined);
  const art = useMusicArt(state?.artwork ?? null);
  const time = useClock(state);

  useEffect(() => {
    const stop = listen<IslandState>(ISLAND_STATE_EVENT, ({ payload }) => setState(payload));
    void emitTo("main", ISLAND_READY_EVENT, null).catch(() => {});
    return () => {
      void stop.then((unlisten) => unlisten());
    };
  }, []);

  const expand = () => {
    window.clearTimeout(closeTimer.current);
    if (open) return;
    setOpen(true);
    send("expand");
  };
  const collapse = () => {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      setOpen(false);
      send("collapse");
    }, 450);
  };

  if (!state) return <div className="island" aria-hidden="true" />;
  const playing = state.status === "playing" || state.status === "loading";
  const progress = state.duration ? Math.min(100, (time / state.duration) * 100) : 0;

  return (
    <div
      className={`island${open ? " is-open" : ""}${playing ? " is-playing" : ""}`}
      onPointerEnter={expand}
      onPointerLeave={collapse}
    >
      <button type="button" className="island-song" onClick={() => send("open")} title="Open in Anime3rb">
        <span className="island-art">
          {art ? <img src={art} alt="" /> : <Icon name={state.live ? "radio" : "music"} size={open ? 22 : 14} />}
        </span>
        <span className="island-titles">
          <span className="island-title" dir="auto">{state.title}</span>
          {open && <span className="island-subtitle" dir="auto">{state.subtitle}</span>}
        </span>
        {!open && (
          <span className="island-meter" aria-hidden="true">
            <span /><span /><span /><span />
          </span>
        )}
      </button>
      {open && (
        <div className="island-panel">
          {state.live ? (
            <div className="island-live"><span />LIVE</div>
          ) : (
            <div className="island-progress">
              <span>{formatTime(time)}</span>
              <div className="island-bar"><span style={{ width: `${progress}%` }} /></div>
              <span>{state.duration ? `-${formatTime(Math.max(0, state.duration - time))}` : "–:––"}</span>
            </div>
          )}
          <div className="island-controls">
            <button type="button" aria-label="Previous" disabled={state.live} onClick={() => send("previous")}>
              <Icon name="skip-previous" size={22} />
            </button>
            <button type="button" className="is-main" aria-label={playing ? "Pause" : "Play"} onClick={() => send("toggle")}>
              <Icon name={playing ? "pause" : "play"} size={26} />
            </button>
            <button type="button" aria-label="Next" disabled={state.live} onClick={() => send("next")}>
              <Icon name="skip-forward" size={22} />
            </button>
          </div>
          <button type="button" className="island-close" aria-label="Hide until the next song" title="Hide until the next song" onClick={() => send("dismiss")}>
            <Icon name="close" size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
