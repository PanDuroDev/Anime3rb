import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import {
  formatTime,
  itemArtwork,
  itemId,
  itemSubtitle,
  itemTitle,
  musicLyrics,
  SOURCE_LABELS,
  type LyricLine,
  type MusicLyrics,
  type PlayableItem,
} from "../lib/music-api";
import { toggleLiked, useIsLiked } from "../lib/music-library";
import {
  currentItem,
  currentTime,
  cycleRepeat,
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
} from "../lib/music-player";
import { isTauri } from "@tauri-apps/api/core";
import { IS_MACOS } from "../lib/platform";
import { Icon } from "./Icon";
import MusicArt, { useArtworkPalette, useMusicArt } from "./MusicArt";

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

function PlayButton({ player, size = 22 }: { player: MusicPlayerState; size?: number }) {
  const playing = player.status === "playing" || player.status === "loading";
  return (
    <button
      type="button"
      className={`music-control music-play${player.status === "loading" ? " is-loading" : ""}`}
      aria-label={playing ? "Pause" : "Play"}
      onClick={togglePlay}
    >
      <Icon name={playing ? "pause" : "play"} size={size} />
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
      <Icon name={liked ? "heart" : "heart-outline"} size={size} />
    </button>
  );
}

function SourceNote({ item }: { item: PlayableItem }) {
  if (item.kind === "station") return <span className="music-source-note">{SOURCE_LABELS.radio}</span>;
  const { track } = item;
  return (
    <span className={`music-source-note${track.fullLength ? "" : " is-preview"}`}>
      {track.fullLength ? SOURCE_LABELS[track.source] : "30-second preview · Deezer"}
    </span>
  );
}

/* ── Mini player ───────────────────────────────────────────────────────── */

/** The bar along the bottom of the window while music is loaded, like Music on macOS. */
export function MiniPlayer() {
  const player = useMusicPlayer();
  const item = currentItem(player);
  if (!item || player.expanded) return null;
  const open = (panel?: "lyrics" | "queue") => {
    if (panel) setPanel(panel);
    setExpanded(true);
  };

  return (
    <section className={`music-mini is-${player.status}`} aria-label="Now playing">
      <Scrubber player={player} compact />
      <button type="button" className="music-mini-now" onClick={() => open()} aria-label={`Open Now Playing: ${itemTitle(item)}`}>
        <MusicArt src={itemArtwork(item)} icon={item.kind === "station" ? "radio" : "music"} className="music-mini-art" />
        <span className="music-mini-copy">
          <span className="music-mini-title" dir="auto">{itemTitle(item)}</span>
          <span className="music-mini-subtitle" dir="auto">
            {player.status === "error" ? player.error : itemSubtitle(item)}
          </span>
        </span>
      </button>
      <div className="music-mini-controls">
        <button type="button" className="music-control is-small music-optional" aria-label="Shuffle" aria-pressed={player.shuffle} onClick={toggleShuffle}>
          <Icon name="shuffle" size={16} />
        </button>
        <button type="button" className="music-control music-optional" aria-label="Previous" onClick={previous}>
          <Icon name="skip-previous" size={18} />
        </button>
        <PlayButton player={player} size={20} />
        <button type="button" className="music-control" aria-label="Next" onClick={next} disabled={player.index >= player.queue.length - 1 && player.repeat !== "all"}>
          <Icon name="skip-forward" size={18} />
        </button>
        <button type="button" className="music-control is-small music-optional" aria-label={`Repeat: ${player.repeat}`} aria-pressed={player.repeat !== "off"} onClick={cycleRepeat}>
          <Icon name={player.repeat === "one" ? "repeat-one" : "repeat"} size={16} />
        </button>
      </div>
      <div className="music-mini-extra">
        <LikeButton item={item} />
        <button type="button" className="music-control is-small" aria-label="Lyrics" onClick={() => open("lyrics")} disabled={item.kind === "station"}>
          <Icon name="lyrics" size={16} />
        </button>
        <button type="button" className="music-control is-small" aria-label="Queue" onClick={() => open("queue")}>
          <Icon name="queue" size={16} />
        </button>
        <VolumeControl player={player} />
        <button type="button" className="music-control is-small" aria-label="Stop and close the player" onClick={stopMusic}>
          <Icon name="close" size={14} />
        </button>
      </div>
    </section>
  );
}

/* ── Lyrics ────────────────────────────────────────────────────────────── */

type LyricsState = { id: string; status: "loading" } | { id: string; status: "done"; lyrics: MusicLyrics | null } | { id: string; status: "error" };

export function activeLyricIndex(lines: LyricLine[], ms: number): number {
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (lines[middle].timeMs <= ms) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/* How far a song's lyrics are moved from their own timing, per song. */
const OFFSETS_KEY = "music-lyrics-offsets";
const OFFSETS_LIMIT = 300;
/** A video this much longer or shorter than the lyrics' recording is another cut. */
export const LYRICS_LENGTH_TOLERANCE_S = 3;

function readOffsets(): Record<string, number> {
  try {
    const value = JSON.parse(localStorage.getItem(OFFSETS_KEY) ?? "{}");
    return value && typeof value === "object" ? value as Record<string, number> : {};
  } catch {
    return {};
  }
}

export function lyricsOffset(id: string): number | undefined {
  const value = readOffsets()[id];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function saveLyricsOffset(id: string, offset: number | undefined) {
  const offsets = readOffsets();
  delete offsets[id];
  if (offset !== undefined) offsets[id] = Math.round(offset);
  const kept = Object.entries(offsets).slice(-OFFSETS_LIMIT);
  try {
    localStorage.setItem(OFFSETS_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Timing just isn't remembered.
  }
}

/** Whether the lyrics were timed to a recording of another length than this one. */
export function lyricsMismatch(lyrics: MusicLyrics, duration: number): boolean {
  const timed = lyrics.durationSeconds ?? 0;
  return duration > 0 && timed > 0 && Math.abs(duration - timed) > LYRICS_LENGTH_TOLERANCE_S;
}

const formatOffset = (ms: number) => `${ms > 0 ? "+" : ms < 0 ? "−" : ""}${(Math.abs(ms) / 1000).toFixed(1)}s`;

function Lyrics({ item, playing, duration }: { item: PlayableItem; playing: boolean; duration: number }) {
  const [state, setState] = useState<LyricsState | null>(null);
  const id = itemId(item);
  useEffect(() => {
    if (item.kind !== "track") return;
    let current = true;
    setState({ id, status: "loading" });
    musicLyrics(item.track).then(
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
  const position = useLivePosition(playing && following, currentTime());
  // Lines change a little early, as Apple Music does, so they feel on time.
  const active = lines && following ? activeLyricIndex(lines, position * 1000 + 250 - shift) : -1;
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
  if (lyrics.instrumental) return <p className="music-lyrics-note">♪ Instrumental</p>;
  if (!lines) {
    return <div className="music-lyrics-plain" dir="auto">{lyrics.plain}</div>;
  }
  return (
    <div className="music-lyrics-wrap">
      <div className="music-lyrics-timing" role="group" aria-label="Lyrics timing">
        {following ? (
          <>
            <span>Timing</span>
            <button type="button" aria-label="Show lyrics earlier" onClick={() => changeOffset(shift - 500)}>−</button>
            <output aria-live="polite">{formatOffset(shift)}</output>
            <button type="button" aria-label="Show lyrics later" onClick={() => changeOffset(shift + 500)}>+</button>
            {offset !== undefined && (
              <button type="button" className="is-text" onClick={() => changeOffset(undefined)}>Reset</button>
            )}
          </>
        ) : (
          <span className="music-lyrics-sync-note">
            <Icon name="lyrics" size={14} />
            This version's length differs from the lyrics. Tap the line being sung to sync them.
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
      {lines.map((line, index) => {
        const distance = Math.abs(index - active);
        return (
          <li
            key={`${line.timeMs}-${index}`}
            className={index === active ? "is-active" : index < active ? "is-past" : undefined}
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
            {line.text || "♪"}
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

  useEffect(() => {
    if (!player.expanded) return;
    sheet.current?.focus();
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
      else if (event.key === " " && !(event.target instanceof HTMLInputElement) && !(event.target as HTMLElement)?.closest("button")) {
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

  if (!item || !player.expanded) return null;
  const playing = player.status === "playing" || player.status === "loading";

  return createPortal(
    <div
      ref={sheet}
      className={`now-playing${playing ? " is-playing" : ""}${panel ? " has-panel" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="Now Playing"
      tabIndex={-1}
      style={style}
      data-platform={IS_MACOS && isTauri() ? "macos" : undefined}
    >
      <div className="now-playing-backdrop" aria-hidden="true">
        {art && <img src={art} alt="" />}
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
        <div className="now-playing-main">
          <div className="now-playing-art">
            <MusicArt src={itemArtwork(item)} icon={item.kind === "station" ? "radio" : "music"} />
          </div>
          <div className="now-playing-info">
            <div className="now-playing-titles">
              <h2 dir="auto">{itemTitle(item)}</h2>
              <p dir="auto">{player.status === "error" ? player.error : itemSubtitle(item)}</p>
              <SourceNote item={item} />
            </div>
            <LikeButton item={item} size={22} />
          </div>
          <Scrubber player={player} live />
          <div className="now-playing-controls">
            <button type="button" className="music-control is-small" aria-label="Shuffle" aria-pressed={player.shuffle} onClick={toggleShuffle}>
              <Icon name="shuffle" size={20} />
            </button>
            <button type="button" className="music-control is-large" aria-label="Previous" onClick={previous}>
              <Icon name="skip-previous" size={30} />
            </button>
            <PlayButton player={player} size={40} />
            <button type="button" className="music-control is-large" aria-label="Next" onClick={next} disabled={player.index >= player.queue.length - 1 && player.repeat !== "all"}>
              <Icon name="skip-forward" size={30} />
            </button>
            <button type="button" className="music-control is-small" aria-label={`Repeat: ${player.repeat}`} aria-pressed={player.repeat !== "off"} onClick={cycleRepeat}>
              <Icon name={player.repeat === "one" ? "repeat-one" : "repeat"} size={20} />
            </button>
          </div>
          <VolumeControl player={player} />
        </div>
        {panel && (
          <aside className={`now-playing-panel is-${panel}`} aria-label={panel === "lyrics" ? "Lyrics" : "Up next"}>
            {panel === "lyrics" ? <Lyrics item={item} playing={playing} duration={player.duration} /> : <Queue player={player} />}
          </aside>
        )}
      </div>
    </div>,
    document.body,
  );
}
