import { useCallback, useContext, useState, type HTMLAttributes, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { ContextMenu, contextMenuPoint, type ContextMenuPoint } from "../../ui/ContextMenu";
import { Icon, type IconName } from "../../ui/Icon";
import MusicArt from "./MusicArt";
import {
  formatTime,
  itemArtwork,
  itemId,
  itemSubtitle,
  itemTitle,
  SOURCE_LABELS,
  UNSUPPORTED_THEMES,
  type MusicStation,
  type MusicTrack,
  type PlayableItem,
} from "../../lib/music-api";
import {
  isLiked,
  toggleLiked,
} from "../../lib/music-library";
import { canDownload, downloadOf, downloadSong, removeDownload, useDownload, useDownloads } from "../../lib/music-downloads";
import { addToQueue, currentItem, playNext, playQueue, playShuffled, togglePlay, useMusicPlayer } from "../../lib/music-player";
import { Button } from "../../ui/Button";
import { Poster } from "../../ui/Poster";
import { ScrollerContext, ShelfArrows, useShelfScroller } from "../../ui/Shelf";

export const trackItems = (tracks: MusicTrack[]): PlayableItem[] => tracks.map((track) => ({ kind: "track", track }));
export const stationItems = (stations: MusicStation[]): PlayableItem[] => stations.map((station) => ({ kind: "station", station }));

/* ── Playing an item ───────────────────────────────────────────────────── */

export function usePlayingId(): { id: string | null; playing: boolean } {
  const player = useMusicPlayer();
  const item = currentItem(player);
  return { id: item ? itemId(item) : null, playing: player.status === "playing" || player.status === "loading" };
}

/**
 * Plays `items[index]`, or pauses it when it's the song already playing. A
 * station plays alone: radio is one station at a time, not a queue of them.
 */
export function playOrToggle(items: PlayableItem[], index: number, playingId: string | null) {
  const item = items[index];
  if (playingId && itemId(item) === playingId) togglePlay();
  else if (item.kind === "station") playQueue([item]);
  else playQueue(items, index);
}

const REMOVE_LABEL = "Remove from this device";
const REMOVE_QUESTION = "Delete from this device?";

function ItemMenu({ item, at, onClose, onRemove }: {
  item: PlayableItem;
  at: ContextMenuPoint;
  onClose: () => void;
  onRemove?: () => void;
}) {
  const liked = isLiked(itemId(item));
  const local = item.kind === "track" && item.track.source === "local";
  const { state: download } = useDownload(itemId(item));
  const track = item.kind === "track" ? item.track : null;
  const busy = download === "waiting" || download === "downloading";
  // Removing asks first, in the menu itself: Delete or Cancel, which goes back.
  const [step, setStep] = useState<"menu" | "confirm" | "back">("menu");
  if (step === "confirm" && onRemove) {
    return (
      <ContextMenu
        x={at.x}
        y={at.y}
        label={`Delete ${itemTitle(item)}?`}
        title={itemTitle(item)}
        note={REMOVE_QUESTION}
        focusItem="Delete"
        onClose={onClose}
        items={[
          { label: "Delete", icon: "delete", onSelect: onRemove },
          { label: "Cancel", icon: "close", keepOpen: true, onSelect: () => setStep("back") },
        ]}
      />
    );
  }
  return (
    <ContextMenu
      x={at.x}
      y={at.y}
      label={`Options for ${itemTitle(item)}`}
      title={itemTitle(item)}
      focusItem={step === "back" ? REMOVE_LABEL : undefined}
      onClose={onClose}
      items={[
        { label: "Play", icon: "play", onSelect: () => playQueue([item]) },
        { label: "Play next", icon: "skip-next", onSelect: () => playNext(item) },
        { label: "Add to queue", icon: "queue", onSelect: () => addToQueue(item) },
        ...(local ? [] : [{ label: liked ? "Remove from Liked" : "Add to Liked", icon: liked ? "heart" as const : "heart-outline" as const, onSelect: () => { toggleLiked(item); } }]),
        ...(track && canDownload(track) && download !== "saved" && !busy
          ? [{ label: download === "failed" ? "Try the download again" : "Download", icon: "download" as const, onSelect: () => { void downloadSong(track); } }]
          : []),
        ...(track && download === "saved" && !onRemove
          ? [{ label: "Remove download", icon: "delete" as const, onSelect: () => { void removeDownload(track.id); } }]
          : []),
        ...(onRemove ? [{ label: REMOVE_LABEL, icon: "delete" as const, keepOpen: true, onSelect: () => setStep("confirm") }] : []),
      ]}
    />
  );
}

function useItemMenu() {
  const [menu, setMenu] = useState<{ item: PlayableItem; at: ContextMenuPoint; opener: HTMLElement; onRemove?: () => void } | null>(null);
  const open = useCallback((item: PlayableItem, event: ReactMouseEvent, onRemove?: () => void) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ item, at: contextMenuPoint(event), opener: event.currentTarget as HTMLElement, onRemove });
  }, []);
  const close = useCallback(() => {
    const opener = menu?.opener;
    setMenu(null);
    // Focus was in the menu, which is gone: back to what opened it, if it's still there.
    setTimeout(() => {
      const focused = document.activeElement;
      if (opener?.isConnected && (!focused || focused === document.body)) opener.focus();
    });
  }, [menu]);
  const element = menu ? <ItemMenu key={itemId(menu.item)} item={menu.item} at={menu.at} onRemove={menu.onRemove} onClose={close} /> : null;
  return { open, element };
}

export function Equalizer() {
  return <span className="music-equalizer" aria-hidden="true"><span /><span /><span /></span>;
}

/* ── Lists and shelves ─────────────────────────────────────────────────── */

/** How many rows a long list shows before "Show all". */
const ROWS_SHOWN = 8;

export function TrackRows({ items, numbered = false, folded = false, onRemove }: {
  items: PlayableItem[];
  numbered?: boolean;
  /** Shows the first rows with "Show all", so the next section stays in reach. */
  folded?: boolean;
  onRemove?: (item: PlayableItem) => void;
}) {
  const { id: playingId, playing } = usePlayingId();
  const menu = useItemMenu();
  const downloads = useDownloads();
  const [open, setOpen] = useState(false);
  // One or two rows more are simply shown.
  const folds = folded && items.length > ROWS_SHOWN + 2;
  const shown = folds && !open ? items.slice(0, ROWS_SHOWN) : items;
  return (
    <>
      <ol className="music-rows">
        {shown.map((item, index) => {
          const current = itemId(item) === playingId;
          const track = item.kind === "track" ? item.track : null;
          return (
            <li key={itemId(item)}>
              <div
                className={`music-row${current ? " is-current" : ""}`}
                role="button"
                tabIndex={0}
                aria-label={`${current && playing ? "Pause" : "Play"} ${itemTitle(item)} by ${itemSubtitle(item)}`}
                onClick={() => playOrToggle(items, index, playingId)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    playOrToggle(items, index, playingId);
                  }
                }}
                onContextMenu={(event) => menu.open(item, event, onRemove ? () => onRemove(item) : undefined)}
              >
                {numbered && <span className="music-row-index">{current && playing ? <Equalizer /> : index + 1}</span>}
                <span className="music-row-art-wrap">
                  <MusicArt src={itemArtwork(item)} icon={item.kind === "station" ? "radio" : "music"} className="music-row-art" round={item.kind === "station"} />
                  <span className="music-row-art-play" aria-hidden="true"><Icon name={current && playing ? "pause" : "play"} size={16} /></span>
                </span>
                <span className="music-row-copy">
                  <span className="music-row-title" dir="auto">
                    {itemTitle(item)}
                    {track?.explicit && <span className="music-explicit" title="Explicit">E</span>}
                  </span>
                  <span className="music-row-subtitle" dir="auto">
                    {track && downloadOf(downloads, track.id).state === "saved" && (
                      <span className="music-row-saved" role="img" aria-label="Downloaded" title="Downloaded"><Icon name="download" size={11} /></span>
                    )}
                    {itemSubtitle(item)}
                  </span>
                </span>
                <span className="music-row-album" dir="auto">{track?.extra ?? track?.album ?? ""}</span>
                <span className="music-row-time">{track ? formatTime(track.durationSeconds) : "Live"}</span>
                <button type="button" className="music-control is-small music-row-more" aria-label={`More options for ${itemTitle(item)}`} onClick={(event) => menu.open(item, event, onRemove ? () => onRemove(item) : undefined)}>
                  <Icon name="more" size={16} />
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      {folds && (
        <button type="button" className="music-pill music-rows-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : `Show all ${items.length}`}
        </button>
      )}
      {menu.element}
    </>
  );
}

/** Home's cards (the same `card` and `poster`), for songs and stations. */
export function Shelf({ items, round = false, ranked = false }: {
  items: PlayableItem[];
  /** Stations: the logo is a circle on the card. */
  round?: boolean;
  /** A chart: each card shows its place. */
  ranked?: boolean;
}) {
  const { id: playingId, playing } = usePlayingId();
  const menu = useItemMenu();
  const scroller = useContext(ScrollerContext);
  return (
    <>
      <div className="music-shelf" role="list" ref={scroller?.ref} onScroll={scroller?.onScroll}>
        {items.map((item, index) => {
          const current = itemId(item) === playingId;
          const track = item.kind === "track" ? item.track : null;
          const badge = ranked ? `#${index + 1}` : track?.extra?.split(" · ")[0];
          return (
            <div role="listitem" key={itemId(item)} className={`music-tile${current ? " is-current" : ""}${round ? " is-round" : ""}`}>
              <button
                type="button"
                className="card"
                aria-label={`${current && playing ? "Pause" : "Play"} ${itemTitle(item)}`}
                onClick={() => playOrToggle(items, index, playingId)}
                onContextMenu={(event) => menu.open(item, event)}
              >
                <Poster
                  art={<><MusicArt src={itemArtwork(item)} icon={item.kind === "station" ? "radio" : "music"} round={round} /><span className="music-tile-play" aria-hidden="true"><Icon name={current && playing ? "pause" : "play"} size={18} /></span></>}
                  badge={badge}
                  name={itemTitle(item)}
                  subtitle={track?.anime ?? itemSubtitle(item)}
                />
              </button>
            </div>
          );
        })}
      </div>
      {menu.element}
    </>
  );
}

export function Section({ title, note, children, action, className = "", extra }: {
  title: string;
  note?: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
  /** More attributes for the section, e.g. drop handlers. */
  extra?: HTMLAttributes<HTMLElement>;
}) {
  const { scroller, edges, page, active } = useShelfScroller();
  return (
    <section className={`music-section ${className}`.trim()} {...extra}>
      <header className="music-section-head">
        <div>
          <h2 title={title} dir="auto">{title}</h2>
          {note && <p title={note}>{note}</p>}
        </div>
        {(action || active) && (
          <div className="music-section-actions">
            {action}
            {active && <ShelfArrows title={title} edges={edges} page={page} />}
          </div>
        )}
      </header>
      <ScrollerContext.Provider value={scroller}>{children}</ScrollerContext.Provider>
    </section>
  );
}

/** Play and Shuffle for a section of songs. */
export function PlayAll({ items, title }: { items: PlayableItem[]; title: string }) {
  if (!items.length) return null;
  return (
    <>
      {items.length > 1 && (
        <button type="button" className="music-pill is-icon" aria-label={`Shuffle ${title}`} title="Shuffle" onClick={() => playShuffled(items)}>
          <Icon name="shuffle" size={14} />
        </button>
      )}
      <button type="button" className="music-pill is-accent" aria-label={`Play ${title}`} onClick={() => playQueue(items)}>
        <Icon name="play" size={14} /> Play
      </button>
    </>
  );
}

/** Says which sources are missing from the page, with a way to ask them again. */
export function Unavailable({ sources, onRetry, retrying = false }: { sources: string[]; onRetry?: () => void; retrying?: boolean }) {
  const quiet = sources.filter((source) => source !== UNSUPPORTED_THEMES)
    .map((source) => (SOURCE_LABELS as Record<string, string>)[source] ?? source);
  const unsupported = quiet.length < sources.length;
  if (!sources.length) return null;
  return (
    <div className="music-unavailable" role="status">
      <span className="music-unavailable-mark" aria-hidden="true"><Icon name="warning" size={18} /></span>
      <div className="music-unavailable-copy">
        {quiet.length > 0 && (
          <>
            <strong>{quiet.join(", ").replace(/, ([^,]*)$/, " and $1")} {quiet.length === 1 ? "isn't" : "aren't"} answering</strong>
            <span>Some music may be missing for now.</span>
          </>
        )}
        {unsupported && (quiet.length > 0
          ? <span>Anime themes can't play on this device.</span>
          : <><strong>Anime themes can't play on this device</strong><span>Their audio format isn't supported here.</span></>)}
      </div>
      {onRetry && quiet.length > 0 && (
        <button type="button" className={`music-pill${retrying ? " is-busy" : ""}`} disabled={retrying} aria-label={retrying ? "Trying…" : "Try again"} title="Try again" onClick={onRetry}>
          <Icon name="refresh" size={14} /> <span>{retrying ? "Trying…" : "Try again"}</span>
        </button>
      )}
    </div>
  );
}

export function SkeletonShelf() {
  return (
    <div className="music-shelf is-skeleton" aria-hidden="true">
      {Array.from({ length: 6 }, (_, index) => <span key={index} className="music-tile-skeleton" />)}
    </div>
  );
}

/** The quiet version of `EmptyState`: an icon over one line. */
export function MusicNote({ icon, size = 22, inline = false, role, children, action }: {
  icon: IconName;
  size?: number;
  /** Inside a section that has more in it. */
  inline?: boolean;
  role?: "alert";
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className={`music-empty${inline ? " is-inline" : ""}`} role={role}>
      <Icon name={icon} size={size} />
      <p>{children}</p>
      {action}
    </div>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <MusicNote icon="warning" role="alert" action={<Button variant="pill" onClick={onRetry}>Try again</Button>}>{message}</MusicNote>;
}

