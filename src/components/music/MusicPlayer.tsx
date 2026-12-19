import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import {
  formatTime,
  itemArtwork,
  itemId,
  itemSubtitle,
  itemTitle,
  SOURCE_LABELS,
  type MusicLyrics,
  type PlayableItem,
} from "../../lib/music-api";
import { canDownload, downloadSong, songLyrics, useDownload } from "../../lib/music-downloads";
import { toggleLiked, useIsLiked } from "../../lib/music-library";
import { activeLyricIndex, lyricRows, lyricsMismatch, lyricsOffset, saveLyricsOffset, type LyricRow } from "../../lib/lyrics-timing";
import {
  currentItem,
  currentTime,
  cycleRepeat,
  isLive,
  jumpTo,
  next,
  previous,
  removeFromQueue,
  seek,
  setExpanded,
  setPanel,
  setVolume,
  stopMusic,
  toggleMute,
  togglePlay,
  toggleShuffle,
  useMusicPlayer,
  type MusicPlayerState,
} from "../../lib/music-player";
import { attachSheet, grabSheet, moveSheet, resetSheet, settleSheet, useMusicSheet, useSheetGestures } from "../../lib/music-sheet";
import { prefersReducedMotion } from "../../lib/motion";
import {
  BACK_DISMISSAL_PRIORITY,
  dismissTopmostBackDismissal,
  registerBackDismissal,
} from "../../lib/navigation-history";
import { useBarGestures } from "../../lib/use-bar-gestures";
import { isTauri } from "@tauri-apps/api/core";
import { IS_MACOS } from "../../lib/platform";
import { Icon, type IconName } from "../../ui/Icon";
import MusicArt, { useArtworkAccent, useArtworkPalette, useMusicArt } from "./MusicArt";
import { SungWords } from "./SungWords";

/* ── Shared pieces ─────────────────────────────────────────────────────── */

/**
 * The playback position, read every frame while `active`. Otherwise it is
 * `fallback` as given: storing it would re-render on every new value.
 */
function useLivePosition(active: boolean, fallback: number): number {
  const [position, setPosition] = useState(fallback);
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const tick = () => {
      setPosition(currentTime());
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [active]);
  return active ? position : fallback;
}

/** A thin macOS-style progress track that thickens on hover and can be dragged. */
export function Scrubber({ player, live = false, compact = false }: { player: MusicPlayerState; live?: boolean; compact?: boolean }) {
  const item = currentItem(player);
  const isLive = item?.kind === "station";
  const smooth = useLivePosition(live && player.status === "playing", player.position);
  const [dragAt, setDragAt] = useState<number | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const duration = player.duration;
  const position = dragAt ?? (live ? smooth : player.position);
  const fraction = duration > 0 ? Math.min(1, position / duration) : 0;

  const at = (event: PointerEvent) => {
    const box = track.current?.getBoundingClientRect();
    if (!box || duration <= 0) return 0;
    const rtl = getComputedStyle(track.current!).direction === "rtl";
    const ratio = (event.clientX - box.left) / box.width;
    return Math.min(1, Math.max(0, rtl ? 1 - ratio : ratio)) * duration;
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "ArrowRight") seek(position + 5);
    else if (event.key === "ArrowLeft") seek(position - 5);
    else return;
    event.preventDefault();
  };

  if (isLive) {
    return (
      <div className={`music-scrubber is-live${compact ? " is-compact" : ""}`}>
        <span className="music-live-badge"><span aria-hidden="true" /> LIVE</span>
      </div>
    );
  }

  return (
    <div className={`music-scrubber${compact ? " is-compact" : ""}${dragAt != null ? " is-dragging" : ""}`}>
      <div
        ref={track}
        className="music-scrubber-track"
        role="slider"
        tabIndex={0}
        aria-label="Song position"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(position)}
        aria-valuetext={`${formatTime(position)} of ${formatTime(duration)}`}
        onKeyDown={onKey}
        onPointerDown={(event) => {
          if (duration <= 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragAt(at(event));
        }}
        onPointerMove={(event) => { if (dragAt != null) setDragAt(at(event)); }}
        onPointerUp={(event) => {
          if (dragAt == null) return;
          seek(at(event));
          setDragAt(null);
        }}
        onPointerCancel={() => setDragAt(null)}
        style={{ "--progress": `${fraction * 100}%` } as CSSProperties}
      >
        <span className="music-scrubber-fill" />
        <span className="music-scrubber-knob" />
      </div>
      {!compact && (
        <div className="music-scrubber-times">
          <span>{formatTime(position)}</span>
          <span>{duration > 0 ? "-" + formatTime(Math.max(0, duration - position)) : formatTime(null)}</span>
        </div>
      )}
    </div>
  );
}

/** An icon that pops in when it changes, as SF Symbols do. */
function SwapIcon({ name, size }: { name: IconName; size: number }) {
  return <span key={name} className="music-icon-swap"><Icon name={name} size={size} /></span>;
}

/** Keeps something on screen for its closing animation. */
function useExit(open: boolean, ms: number): { shown: boolean; closing: boolean } {
  const [kept, setKept] = useState(open);
  useEffect(() => {
    if (open) {
      setKept(true);
      return;
    }
    const timer = window.setTimeout(() => setKept(false), ms);
    return () => window.clearTimeout(timer);
  }, [open, ms]);
  return { shown: open || kept, closing: !open && kept };
}

/** Slides an element to its new place when `layout` changes, instead of jumping. */
function useGlide<T extends HTMLElement>(layout: unknown) {
  const ref = useRef<T>(null);
  const last = useRef<{ layout: unknown; x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      last.current = null;
      return;
    }
    const before = last.current;
    const box = element.getBoundingClientRect();
    last.current = { layout, x: box.left, y: box.top };
    if (!before || before.layout === layout || !element.animate) return;
    if (prefersReducedMotion()) return;
    element.animate(
      [{ transform: `translate(${before.x - box.left}px, ${before.y - box.top}px)` }, { transform: "none" }],
      { duration: 520, easing: "cubic-bezier(.32, .72, 0, 1)" },
    );
  });
  return ref;
}

function PlayButton({ player, size = 22 }: { player: MusicPlayerState; size?: number }) {
  const playing = player.status === "playing" || player.status === "loading";
  return (
    <button
      type="button"
      className={`music-control music-play${player.status === "loading" ? " is-loading" : ""}`}
      aria-label={playing ? "Pause" : "Play"}
      onClick={togglePlay}
    >
      <SwapIcon name={playing ? "pause" : "play"} size={size} />
    </button>
  );
}

function VolumeControl({ player }: { player: MusicPlayerState }) {
  const level = player.muted ? 0 : player.volume;
  return (
    <div className="music-volume">
      <button type="button" className="music-control is-small" aria-label={player.muted ? "Unmute" : "Mute"} onClick={toggleMute}>
        <Icon name={level === 0 ? "volume-mute" : "volume"} size={16} />
      </button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={level}
        aria-label="Volume"
        onChange={(event) => setVolume(Number(event.target.value))}
        style={{ "--level": `${level * 100}%` } as CSSProperties}
      />
    </div>
  );
}

function LikeButton({ item, size = 18 }: { item: PlayableItem; size?: number }) {
  const liked = useIsLiked(itemId(item));
  if (item.kind === "track" && item.track.source === "local") return null;
  return (
    <button
      type="button"
      className={`music-control is-small music-like${liked ? " is-on" : ""}`}
      aria-label={liked ? "Remove from Liked" : "Add to Liked"}
      aria-pressed={liked}
      onClick={(event) => {
        event.stopPropagation();
        toggleLiked(item);
      }}
    >
      <SwapIcon name={liked ? "heart" : "heart-outline"} size={size} />
    </button>
  );
}

/** Keeps the song for offline; a ring fills while it arrives. Removing is on the Downloads page. */
function DownloadButton({ item, size = 22 }: { item: PlayableItem; size?: number }) {
  const { state, progress } = useDownload(itemId(item));
  if (item.kind !== "track" || (!canDownload(item.track) && state !== "saved")) return null;
  const busy = state === "waiting" || state === "downloading";
  const label = state === "saved" ? "Downloaded" : busy ? "Downloading" : state === "failed" ? "Download failed. Try again" : "Download";
  return (
    <button
      type="button"
      className={`music-control is-small music-download${state === "saved" ? " is-on" : ""}${busy ? " is-busy" : ""}`}
      aria-label={label}
      title={label}
      disabled={busy || state === "saved"}
      style={{ "--progress": `${progress * 100}%` } as CSSProperties}
      onClick={() => void downloadSong(item.track)}
    >
      <SwapIcon name={state === "saved" ? "check" : state === "failed" ? "refresh" : "download"} size={busy ? size - 6 : size} />
    </button>
  );
}

function SourceNote({ item }: { item: PlayableItem }) {
  if (item.kind === "station") return <span className="music-source-note">{SOURCE_LABELS.radio}</span>;
  const { track } = item;
  return <span className="music-source-note">{SOURCE_LABELS[track.source]}</span>;
}

/**
 * The controls that move through the queue or change its order. Live radio
 * has none of them, here as in the island (MusicIsland.tsx).
 */
export function queueControls(player: MusicPlayerState): { live: boolean; canNext: boolean } {
  const live = isLive(currentItem(player));
  const atEnd = player.index >= player.queue.length - 1 && player.repeat !== "all";
  return { live, canNext: !live && !atEnd };
}

/* ── Mini player ───────────────────────────────────────────────────────── */

const PULLED_SHEET = { grab: (y: number) => grabSheet(y, true), move: moveSheet, settle: settleSheet };

/** The bar along the bottom of the window while music is loaded, like Music on macOS. */
export function MiniPlayer() {
  const player = useMusicPlayer();
  const item = currentItem(player);
  const accent = useArtworkAccent(useMusicArt(item ? itemArtwork(item) : null));
  const gestures = useBarGestures({ onDismiss: stopMusic, sheet: PULLED_SHEET });
  const { held } = useMusicSheet();
  // Under the sheet while a finger moves it, so it is there when it goes down.
  if (!item || (player.expanded && !held)) return null;
  const { live, canNext } = queueControls(player);
  const open = (panel?: "lyrics" | "queue") => {
    if (panel) setPanel(panel);
    setExpanded(true);
  };

  return (
    <section
      className={`music-mini is-${player.status}`}
      aria-label="Now playing"
      style={(accent ? { "--song-tint": accent } : {}) as CSSProperties}
      {...gestures}
    >
      <Scrubber player={player} compact />
      <button type="button" className="music-mini-now" onClick={() => open()} aria-label={`Open Now Playing: ${itemTitle(item)}`}>
        <MusicArt src={itemArtwork(item)} icon={item.kind === "station" ? "radio" : "music"} className="music-mini-art" />
        <span key={itemId(item)} className="music-mini-copy">
          <span className="music-mini-title" dir="auto">{itemTitle(item)}</span>
          <span className="music-mini-subtitle" dir="auto">
            {player.status === "error" ? player.error : itemSubtitle(item)}
          </span>
        </span>
      </button>
      <div className="music-mini-controls">
        <button type="button" className="music-control is-small music-optional" aria-label="Shuffle" aria-pressed={player.shuffle} onClick={toggleShuffle} disabled={live}>
          <Icon name="shuffle" size={16} />
        </button>
        <button type="button" className="music-control music-optional" aria-label="Previous" onClick={previous} disabled={live}>
          <Icon name="skip-previous" size={18} />
        </button>
        <PlayButton player={player} size={20} />
        <button type="button" className="music-control" aria-label="Next" onClick={next} disabled={!canNext}>
          <Icon name="skip-next" size={18} />
        </button>
        <button type="button" className="music-control is-small music-optional" aria-label={`Repeat: ${player.repeat}`} aria-pressed={player.repeat !== "off"} onClick={cycleRepeat} disabled={live}>
          <Icon name={player.repeat === "one" ? "repeat-one" : "repeat"} size={16} />
        </button>
      </div>
      <div className="music-mini-extra">
        {item.kind === "track" && player.duration > 0 && (
          <span className="music-mini-time">{formatTime(player.position)} / {formatTime(player.duration)}</span>
        )}
        <LikeButton item={item} />
        <button type="button" className="music-control is-small" aria-label="Lyrics" onClick={() => open("lyrics")} disabled={item.kind === "station"}>
          <Icon name="lyrics" size={16} />
        </button>
        <button type="button" className="music-control is-small" aria-label="Queue" onClick={() => open("queue")}>
          <Icon name="queue" size={16} />
        </button>
        <VolumeControl player={player} />
        <button type="button" className="music-control is-small music-mini-close" aria-label="Stop and close the player" onClick={stopMusic}>
          <Icon name="close" size={14} />
        </button>
      </div>
    </section>
  );
}

/* ── Lyrics ────────────────────────────────────────────────────────────── */

export { activeLyricIndex, lyricsMismatch, lyricsOffset } from "../../lib/lyrics-timing";

type LyricsState = { id: string; status: "loading" } | { id: string; status: "done"; lyrics: MusicLyrics | null } | { id: string; status: "error" };

const formatOffset = (ms: number) => `${ms > 0 ? "+" : ms < 0 ? "−" : ""}${(Math.abs(ms) / 1000).toFixed(1)}s`;

/** The row being sung. Follows the song each frame, but renders only when the row changes. */
function useSungRow(rows: LyricRow[] | null, shift: number, playing: boolean): number {
  // Lines change a little early, as Apple Music does, so they feel on time.
  const find = () => (rows ? activeLyricIndex(rows, currentTime() * 1000 + 250 - shift) : -1);
  const [row, setRow] = useState(find);
  // Paused, the time only moves when the listener seeks, which renders this.
  useEffect(() => setRow(find()));
  useEffect(() => {
    if (!rows || !playing) return;
    let frame = requestAnimationFrame(function tick() {
      setRow(find());
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [rows, shift, playing]);
  return row;
}

function Lyrics({ item, playing, duration }: { item: PlayableItem; playing: boolean; duration: number }) {
  const [state, setState] = useState<LyricsState | null>(null);
  const id = itemId(item);
  useEffect(() => {
    if (item.kind !== "track") return;
    let current = true;
    setState({ id, status: "loading" });
    songLyrics(item.track).then(
      (lyrics) => { if (current) setState({ id, status: "done", lyrics }); },
      () => { if (current) setState({ id, status: "error" }); },
    );
    return () => {
      current = false;
    };
  }, [id, item]);

  const [offset, setOffset] = useState<number | undefined>(() => lyricsOffset(id));
  useEffect(() => setOffset(lyricsOffset(id)), [id]);
  const changeOffset = (next: number | undefined) => {
    setOffset(next);
    saveLyricsOffset(id, next);
  };

  const done = state?.id === id && state.status === "done" ? state.lyrics : null;
  const lines = done?.synced ?? null;
  // Lyrics timed to another cut (a video's intro, a remix) would run ahead or
  // behind: they don't follow the song until the listener syncs them.
  const mismatch = !!done && lyricsMismatch(done, duration);
  const following = !!lines && (!mismatch || offset !== undefined);
  const shift = offset ?? 0;
  const rows = useMemo(() => {
    const all = lines ? lyricRows(lines) : [];
    // Only sung lines can be tapped to sync.
    return following ? all : all.filter((row) => !row.rest);
  }, [lines, following]);
  const active = useSungRow(following ? rows : null, shift, playing);
  const list = useRef<HTMLOListElement>(null);
  const userScrolledAt = useRef(0);

  useEffect(() => {
    const box = list.current;
    const line = box?.children[Math.max(active, 0)] as HTMLElement | undefined;
    if (!box || !line || Date.now() - userScrolledAt.current < 3500) return;
    box.scrollTo({ top: line.offsetTop - box.clientHeight * 0.32, behavior: "smooth" });
  }, [active]);

  if (item.kind === "station") return <p className="music-lyrics-note">Live radio has no lyrics.</p>;
  if (!state || state.id !== id || state.status === "loading") {
    return <div className="music-lyrics-loading" aria-label="Loading lyrics"><span /><span /><span /></div>;
  }
  if (state.status === "error") return <p className="music-lyrics-note">Lyrics couldn't be loaded.</p>;
  const lyrics = state.lyrics;
  if (!lyrics) return <p className="music-lyrics-note">No lyrics for this song.</p>;
  if (lyrics.instrumental) return <p className="music-lyrics-note"><Icon name="music" size={22} /> Instrumental</p>;
  if (!lines) {
    return <div className="music-lyrics-plain" dir="auto">{lyrics.plain}</div>;
  }
  return (
    <div className="music-lyrics-wrap">
      <div className="music-lyrics-timing" role="group" aria-label="Lyrics timing">
        {following ? (
          <>
            <span>Timing</span>
            <button type="button" aria-label="Show lyrics earlier" onClick={() => changeOffset(shift - 500)}><Icon name="minimize" size={12} /></button>
            <output aria-live="polite">{formatOffset(shift)}</output>
            <button type="button" aria-label="Show lyrics later" onClick={() => changeOffset(shift + 500)}><Icon name="plus" size={12} /></button>
            {offset !== undefined && (
              <button type="button" className="is-text" onClick={() => changeOffset(undefined)}>Reset</button>
            )}
          </>
        ) : (
          <span className="music-lyrics-sync-note">
            <Icon name="lyrics" size={14} />
            These lyrics were timed to another version of the song. Tap the line being sung to sync them.
          </span>
        )}
      </div>
    <ol
      ref={list}
      className={`music-lyrics${following ? "" : " is-unsynced"}`}
      aria-label="Lyrics"
      onWheel={() => { userScrolledAt.current = Date.now(); }}
      onTouchMove={() => { userScrolledAt.current = Date.now(); }}
    >
      {rows.map((line, index) => {
        const distance = Math.abs(index - active);
        const state = index === active ? "is-active" : index < active ? "is-past" : "";
        return (
          <li
            key={`${line.timeMs}-${index}`}
            className={`${state}${line.rest ? " is-rest" : ""}`.trim() || undefined}
            style={{ "--distance": Math.min(distance, 6) } as CSSProperties}
            dir="auto"
            onClick={() => {
              userScrolledAt.current = 0;
              // Synced, a line jumps the song there; not yet, the line being
              // sung is the one tapped, which sets the timing.
              if (following) seek((line.timeMs + shift) / 1000);
              else changeOffset(currentTime() * 1000 - line.timeMs + 250);
            }}
          >
            {index === active && line.words?.length
              ? <SungWords words={line.words} clock={() => currentTime() * 1000 - shift} running={playing} />
              : line.text}
          </li>
        );
      })}
    </ol>
    </div>
  );
}

/* ── Queue ─────────────────────────────────────────────────────────────── */

function Queue({ player }: { player: MusicPlayerState }) {
  const upcoming = player.queue.slice(player.index + 1);
  return (
    <div className="music-queue">
      <h3>Playing next</h3>
      {upcoming.length === 0 ? (
        <p className="music-lyrics-note is-small">Nothing else is queued.</p>
      ) : (
        <ol>
          {upcoming.map((item, offset) => {
            const index = player.index + 1 + offset;
            return (
              <li key={`${itemId(item)}-${index}`}>
                <button type="button" className="music-queue-item" onClick={() => jumpTo(index)}>
                  <MusicArt src={itemArtwork(item)} icon={item.kind === "station" ? "radio" : "music"} className="music-queue-art" />
                  <span className="music-queue-copy">
                    <span dir="auto">{itemTitle(item)}</span>
                    <span dir="auto">{itemSubtitle(item)}</span>
                  </span>
                </button>
                <button type="button" className="music-control is-small" aria-label={`Remove ${itemTitle(item)} from the queue`} onClick={() => removeFromQueue(index)}>
                  <Icon name="close" size={12} />
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/** The song that comes after this one, if there is one. */
function upNext(player: MusicPlayerState): PlayableItem | null {
  if (player.repeat === "one" || isLive(currentItem(player))) return null;
  const following = player.queue[player.index + 1] ?? (player.repeat === "all" && player.queue.length > 1 ? player.queue[0] : undefined);
  return following ?? null;
}

/* ── Now Playing ───────────────────────────────────────────────────────── */

/**
 * The full-window player: the artwork's colours drift behind a large cover,
 * with synced lyrics or the queue beside it, like Music on macOS.
 */
export function NowPlaying() {
  const player = useMusicPlayer();
  const item = currentItem(player);
  const art = useMusicArt(item ? itemArtwork(item) : null);
  const palette = useArtworkPalette(art);
  const panel = item?.kind === "station" && player.panel === "lyrics" ? "queue" : player.panel;
  const sheet = useRef<HTMLDivElement>(null);
  const exit = useExit(player.expanded, 300);
  const held = useMusicSheet();
  const pull = useSheetGestures();
  const shown = player.expanded || held.held || (exit.shown && !held.gone);
  const closing = exit.closing && !held.held && !held.gone;
  const main = useGlide<HTMLDivElement>(Boolean(panel));
  const visible = Boolean(item) && shown;

  useLayoutEffect(() => {
    if (!visible) return;
    attachSheet(sheet.current);
    return () => attachSheet(null);
  }, [visible]);
  useEffect(() => {
    if (!exit.shown && !held.held) resetSheet();
  }, [exit.shown, held.held]);

  useLayoutEffect(() => {
    if (!player.expanded) return;
    return registerBackDismissal(() => setExpanded(false), BACK_DISMISSAL_PRIORITY.nowPlaying);
  }, [player.expanded]);

  useEffect(() => {
    if (!player.expanded) return;
    sheet.current?.focus();
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        if (dismissTopmostBackDismissal()) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      } else if (event.key === " " && !(event.target instanceof HTMLInputElement) && !(event.target as HTMLElement)?.closest("button")) {
        event.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [player.expanded]);

  const style = useMemo(() => (palette ? {
    "--np-a": palette[0],
    "--np-b": palette[1],
    "--np-c": palette[2],
  } : {}) as CSSProperties, [palette]);

  if (!item || !shown) return null;
  const playing = player.status === "playing" || player.status === "loading";
  const following = upNext(player);
  const { live, canNext } = queueControls(player);

  return createPortal(
    <div
      ref={sheet}
      className={`now-playing${playing ? " is-playing" : ""}${panel ? " has-panel" : ""}${closing ? " is-closing" : ""}${held.pulled ? " is-pulled" : ""}${held.held ? " is-held" : ""}`}
      role="dialog"
      aria-modal={!closing}
      aria-hidden={closing || undefined}
      aria-label="Now Playing"
      tabIndex={-1}
      style={style}
      data-platform={IS_MACOS && isTauri() ? "macos" : undefined}
      {...pull}
    >
      <span className="now-playing-grabber" aria-hidden="true" />
      <div className="now-playing-backdrop" aria-hidden="true">
        {art && <img key={art} src={art} alt="" />}
        <span className="now-playing-blob is-a" />
        <span className="now-playing-blob is-b" />
        <span className="now-playing-blob is-c" />
      </div>
      <header className="now-playing-header" data-tauri-drag-region>
        <button type="button" className="music-control is-glass" aria-label="Close Now Playing" onClick={() => setExpanded(false)}>
          <Icon name="chevron-down" size={22} />
        </button>
        <div className="now-playing-tabs" role="group" aria-label="Side panel">
          <button type="button" aria-pressed={panel === "lyrics"} disabled={item.kind === "station"} onClick={() => setPanel(panel === "lyrics" ? null : "lyrics")}>
            <Icon name="lyrics" size={16} /> <span>Lyrics</span>
          </button>
          <button type="button" aria-pressed={panel === "queue"} onClick={() => setPanel(panel === "queue" ? null : "queue")}>
            <Icon name="queue" size={16} /> <span>Up next</span>
          </button>
        </div>
      </header>

      <div className="now-playing-body">
        <div ref={main} className="now-playing-main">
          <div className="now-playing-art">
            <MusicArt src={itemArtwork(item)} icon={item.kind === "station" ? "radio" : "music"} />
          </div>
          <div className="now-playing-info">
            <div key={itemId(item)} className="now-playing-titles">
              <h2 dir="auto">{itemTitle(item)}</h2>
              <p dir="auto">{player.status === "error" ? player.error : itemSubtitle(item)}</p>
              <SourceNote item={item} />
            </div>
            <DownloadButton item={item} />
            <LikeButton item={item} size={22} />
          </div>
          <Scrubber player={player} live />
          <div className="now-playing-controls">
            <button type="button" className="music-control is-small" aria-label="Shuffle" aria-pressed={player.shuffle} onClick={toggleShuffle} disabled={live}>
              <Icon name="shuffle" size={20} />
            </button>
            <button type="button" className="music-control is-large" aria-label="Previous" onClick={previous} disabled={live}>
              <Icon name="skip-previous" size={30} />
            </button>
            <PlayButton player={player} size={40} />
            <button type="button" className="music-control is-large" aria-label="Next" onClick={next} disabled={!canNext}>
              <Icon name="skip-next" size={30} />
            </button>
            <button type="button" className="music-control is-small" aria-label={`Repeat: ${player.repeat}`} aria-pressed={player.repeat !== "off"} onClick={cycleRepeat} disabled={live}>
              <Icon name={player.repeat === "one" ? "repeat-one" : "repeat"} size={20} />
            </button>
          </div>
          <VolumeControl player={player} />
          {!panel && following && (
            <button type="button" className="now-playing-next" onClick={() => setPanel("queue")} aria-label={`Up next: ${itemTitle(following)}. Show the queue`}>
              <MusicArt src={itemArtwork(following)} icon={following.kind === "station" ? "radio" : "music"} className="now-playing-next-art" />
              <span className="now-playing-next-copy">
                <span>Up next</span>
                <span dir="auto">{itemTitle(following)}</span>
              </span>
              <Icon name="queue" size={16} />
            </button>
          )}
        </div>
        {panel && (
          <aside key={panel} className={`now-playing-panel is-${panel}`} aria-label={panel === "lyrics" ? "Lyrics" : "Up next"}>
            {panel === "lyrics" ? <Lyrics item={item} playing={playing} duration={player.duration} /> : <Queue player={player} />}
          </aside>
        )}
      </div>
    </div>,
    document.body,
  );
}
