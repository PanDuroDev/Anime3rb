import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import {
  traceIsland,
  type IslandCommand,
  type IslandState,
} from "../lib/island-protocol";
import { lyricRows, lyricsOffset, sungLine, type LyricRow } from "../lib/lyrics-timing";
import { songLyrics } from "../lib/music-downloads";
import { formatTime, type MusicLyrics } from "../lib/music-api";
import { IS_WINDOWS } from "../lib/platform";
import { Icon } from "./Icon";
import { isLetterboxed, useArtworkAccent, useMusicArt } from "./MusicArt";
import { SungWords } from "./SungWords";

/** How far a finger moves up before it counts as a swipe. */
const SWIPE_PX = 18;

/** Buttons go through Rust, which owns this window, to the main window. */
const send = (command: IslandCommand) => void invoke("music_island_command", { command }).catch(() => {});

const REPEAT_LABELS = { off: "Repeat: off", all: "Repeat: all", one: "Repeat: one song" } as const;

/** How often the island asks Rust for the song. */
const POLL_MS = 500;

/** The song's time, run forward between updates while it plays. */
function useClock(state: IslandState | null, every: number): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (state?.status !== "playing") return;
    const timer = window.setInterval(() => setTick((tick) => tick + 1), every);
    return () => window.clearInterval(timer);
  }, [state?.status, every]);
  return state ? songTime(state) : 0;
}

function songTime(state: IslandState): number {
  const running = state.status === "playing" ? (Date.now() - state.at) / 1000 : 0;
  return state.duration ? Math.min(state.position + running, state.duration) : state.position + running;
}

/** The song's lyrics, when it has any; fetched once per song. */
function useIslandLyrics(track: IslandState["track"]): MusicLyrics | null {
  const [lyrics, setLyrics] = useState<{ id: string; lyrics: MusicLyrics | null } | null>(null);
  const id = track?.id;
  useEffect(() => {
    if (!track) return;
    let current = true;
    songLyrics(track).then(
      (found) => { if (current) setLyrics({ id: track.id, lyrics: found }); },
      () => { if (current) setLyrics({ id: track.id, lyrics: null }); },
    );
    return () => {
      current = false;
    };
    // A new song is a new id; the rest of the track doesn't change with it.
  }, [id]);
  return lyrics && lyrics.id === id ? lyrics.lyrics : null;
}

/** The last cover stays while the next one loads, so a new song doesn't flash the note icon. */
function useHeldArt(src: string | null): { src: string | null; url: string } | null {
  const url = useMusicArt(src);
  const [held, setHeld] = useState<{ src: string | null; url: string } | null>(null);
  useEffect(() => {
    if (url) {
      setHeld({ src, url });
      return;
    }
    const timer = window.setTimeout(() => setHeld(null), src ? 1500 : 0);
    return () => window.clearTimeout(timer);
  }, [src, url]);
  return url ? { src, url } : held;
}

/**
 * The desktop Dynamic Island: a black pill at the top of the screen, outside
 * the app. Compact, it shows the artwork, the song and a level meter; hovered,
 * it opens to the controls and the song's progress.
 */
export default function MusicIsland() {
  const [state, setState] = useState<IslandState | null>(null);

  useEffect(() => {
    // The song comes from Rust, asked for in a loop: window events between
    // the two windows proved unreliable on Windows.
    let heard = false;
    let busy = false;
    let last = "";
    traceIsland("island page loaded");
    const ask = () => {
      if (busy) return;
      busy = true;
      invoke<IslandState | null>("music_island_state")
        .then((next) => {
          if (!next) return;
          if (!heard) traceIsland(`island got the song: ${next.title}`);
          heard = true;
          // Only a change re-renders (the time moves on its own between).
          const key = `${next.title}|${next.subtitle}|${next.artwork}|${next.status}|${Math.round(next.position)}|${next.duration}|${next.shuffle}|${next.repeat}`;
          if (key === last) return;
          last = key;
          setState(next);
        })
        .catch(() => {})
        .finally(() => { busy = false; });
    };
    ask();
    const timer = window.setInterval(ask, POLL_MS);
    return () => window.clearInterval(timer);
  }, []);

  // On Windows the window is transparent and the pill grows inside it;
  // elsewhere the window is the pill and takes its size.
  const stage = `island-stage${IS_WINDOWS ? "" : " is-fill"}`;
  if (!state) return <div className={stage} aria-hidden="true" />;
  return <IslandPill state={state} stage={stage} send={send} onState={setState} />;
}

/** The pill itself. With `touch` it opens on a tap instead of under the pointer. */
export function IslandPill({ state, stage, send, onState, touch = false }: {
  state: IslandState;
  stage: string;
  send: (command: IslandCommand) => void;
  /** Shows a new time at once, before the player's own update. */
  onState?: (state: IslandState) => void;
  touch?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [dragAt, setDragAt] = useState<number | null>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const pill = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ id: number; y: number } | null>(null);
  const art = useHeldArt(state.artwork);
  const accent = useArtworkAccent(art?.url ?? null);
  const found = useIslandLyrics(state.track);
  // With the song's rests in between, so a line doesn't stay through a solo.
  const lyrics = useMemo(() => (found?.synced ? { ...found, synced: lyricRows(found.synced) } : found), [found]);
  // Lyrics need a finer clock than the progress bar.
  const time = useClock(state, lyrics?.synced?.length ? 200 : 500);
  const lineIndex = state.track ? sungLine(lyrics, state.track.id, time, state.duration) : -1;
  const row: LyricRow | undefined = lyrics?.synced?.[lineIndex];
  const line = row && !row.rest ? row : null;

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  // A tap anywhere else closes it.
  useEffect(() => {
    if (!touch || !open) return;
    const outside = (event: globalThis.PointerEvent) => {
      if (!pill.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [touch, open]);

  // A short pause before opening, so passing over the pill doesn't open it,
  // and a longer one before closing, as macOS does.
  const expand = () => {
    window.clearTimeout(closeTimer.current);
    if (open) return;
    closeTimer.current = window.setTimeout(() => {
      setOpen(true);
      send("expand");
    }, 90);
  };
  const collapse = () => {
    window.clearTimeout(closeTimer.current);
    if (!open) return;
    closeTimer.current = window.setTimeout(() => {
      setOpen(false);
      send("collapse");
    }, 380);
  };

  const playing = state.status === "playing" || state.status === "loading";
  const shift = state.track ? lyricsOffset(state.track.id) ?? 0 : 0;
  const lyricText = (row: LyricRow) => row.words?.length
    ? (
      <SungWords
        words={row.words}
        clock={() => songTime(state) * 1000 - shift}
        running={state.status === "playing"}
        follow
      />
    )
    : row.text;
  const shownTime = dragAt ?? time;
  const shownProgress = state.duration ? Math.min(100, (shownTime / state.duration) * 100) : 0;
  /** Seconds at the pointer on the progress bar. */
  const at = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    return ratio * state.duration;
  };
  const seekTo = (seconds: number) => {
    send({ seek: seconds });
    // Show the new time at once; the app's update follows.
    onState?.({ ...state, position: seconds, at: Date.now() });
  };
  const hover = { onPointerEnter: expand, onPointerLeave: collapse };
  // Swiped up, the open pill closes and the resting one leaves until the next song.
  const swiped = {
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      if (!(event.target as HTMLElement).closest("[role='slider']")) swipe.current = { id: event.pointerId, y: event.clientY };
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      if (swipe.current?.id !== event.pointerId || swipe.current.y - event.clientY < SWIPE_PX) return;
      swipe.current = null;
      if (open) setOpen(false);
      else send("dismiss");
    },
    onPointerUp: () => { swipe.current = null; },
    onPointerCancel: () => { swipe.current = null; },
  };

  return (
    <div className={stage}>
      <div
        ref={pill}
        className={`island${open ? " is-open" : ""}${playing ? " is-playing" : ""}`}
        {...(touch ? swiped : hover)}
        style={(accent ? { "--cover": accent } : {}) as CSSProperties}
      >
        <span className="island-glow" aria-hidden="true" />
        {/* At rest: the cover and the level bars, like a Live Activity. */}
        <div className="island-compact" aria-hidden={open}>
          {/* The line being sung takes the title's place, as each line comes. */}
          <span key={line?.timeMs ?? state.title} className={`island-compact-title${line ? " is-lyric" : ""}${line?.words?.length ? " is-sung" : ""}`} dir="auto">
            {line ? lyricText(line) : state.title}
          </span>
        </div>
        {touch && !open && (
          <button type="button" className="island-tap" aria-expanded={false} aria-label={`Show controls: ${state.title}`} onClick={() => setOpen(true)} />
        )}

        {/* Open: the song, its progress and the controls. */}
        <div className="island-expanded" aria-hidden={!open}>
          <div className="island-head">
            <button type="button" className="island-song" tabIndex={open ? 0 : -1} onClick={() => send("open")} title="Open in Anime3rb">
              <span key={state.title} className="island-titles">
                <span className="island-title" dir="auto">{state.title}</span>
                <span className="island-subtitle" dir="auto">{state.subtitle}</span>
              </span>
            </button>
          </div>
          <p key={row?.timeMs ?? ""} className={`island-lyric${row ? "" : " is-empty"}${row?.words?.length ? " is-sung" : ""}`} dir="auto" aria-live="off">
            {row ? lyricText(row) : lyrics?.synced?.length ? <Icon name="music" size={14} /> : null}
          </p>
          {state.live ? (
            <div className="island-live"><span />LIVE</div>
          ) : (
            <div className="island-progress">
              <span>{formatTime(shownTime)}</span>
              <div
                className={`island-bar${dragAt != null ? " is-dragging" : ""}`}
                role="slider"
                tabIndex={open ? 0 : -1}
                aria-label="Song position"
                aria-valuemin={0}
                aria-valuemax={Math.round(state.duration)}
                aria-valuenow={Math.round(shownTime)}
                aria-valuetext={formatTime(shownTime)}
                onPointerDown={(event) => {
                  if (!state.duration) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  setDragAt(at(event));
                }}
                onPointerMove={(event) => { if (dragAt != null) setDragAt(at(event)); }}
                onPointerUp={(event) => {
                  if (dragAt == null) return;
                  seekTo(at(event));
                  setDragAt(null);
                }}
                onPointerCancel={() => setDragAt(null)}
                onKeyDown={(event) => {
                  const step = event.key === "ArrowRight" ? 5 : event.key === "ArrowLeft" ? -5 : 0;
                  if (!step || !state.duration) return;
                  event.preventDefault();
                  seekTo(Math.min(state.duration, Math.max(0, time + step)));
                }}
              >
                <span className="island-bar-fill" style={{ width: `${shownProgress}%` }} />
                <span className="island-bar-knob" style={{ left: `${shownProgress}%` }} />
              </div>
              <span>{state.duration ? `-${formatTime(Math.max(0, state.duration - shownTime))}` : "–:––"}</span>
            </div>
          )}
          <div className="island-controls">
            <button type="button" tabIndex={open ? 0 : -1} className="is-mode" aria-label="Shuffle" title="Shuffle" aria-pressed={state.shuffle} disabled={state.live} onClick={() => send("shuffle")}>
              <Icon name="shuffle" size={16} />
            </button>
            <button type="button" tabIndex={open ? 0 : -1} aria-label="Previous" disabled={state.live} onClick={() => send("previous")}>
              <Icon name="skip-previous" size={20} />
            </button>
            <button type="button" tabIndex={open ? 0 : -1} className="is-main" aria-label={playing ? "Pause" : "Play"} onClick={() => send("toggle")}>
              <span key={playing ? "pause" : "play"} className="island-swap"><Icon name={playing ? "pause" : "play"} size={24} /></span>
            </button>
            <button type="button" tabIndex={open ? 0 : -1} aria-label="Next" disabled={state.live} onClick={() => send("next")}>
              <Icon name="skip-next" size={20} />
            </button>
            <button type="button" tabIndex={open ? 0 : -1} className="is-mode" aria-label={REPEAT_LABELS[state.repeat]} title={REPEAT_LABELS[state.repeat]} aria-pressed={state.repeat !== "off"} disabled={state.live} onClick={() => send("repeat")}>
              <span key={state.repeat === "one" ? "one" : "all"} className="island-swap"><Icon name={state.repeat === "one" ? "repeat-one" : "repeat"} size={16} /></span>
            </button>
            <button type="button" tabIndex={open ? 0 : -1} className="island-close" aria-label="Hide until the next song" title="Hide until the next song" onClick={() => send("dismiss")}>
              <Icon name="close" size={12} />
            </button>
          </div>
        </div>

        {/* One cover and one meter for both sizes: they travel and grow with the pill. */}
        <span className={`island-art${isLetterboxed(art?.src) ? " is-letterboxed" : ""}`} aria-hidden="true">
          {art
            ? <img key={art.url} src={art.url} alt="" draggable={false} />
            : <Icon name={state.live ? "radio" : "music"} size={14} />}
        </span>
        <span className="island-meter" aria-hidden="true">
          <span /><span /><span /><span />
        </span>
      </div>
    </div>
  );
}
