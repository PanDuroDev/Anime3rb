import { createContext, Fragment, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type HTMLAttributes, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import ContextMenu, { contextMenuPoint, type ContextMenuPoint } from "../components/ContextMenu";
import { Icon, type IconName } from "../components/Icon";
import MusicArt from "../components/MusicArt";
import { MUSIC_SEARCH_SOURCES } from "../components/MusicSearchBox";
import {
  formatTime,
  itemArtwork,
  itemId,
  itemSubtitle,
  itemTitle,
  musicHome,
  musicSearch,
  refreshMusicHome,
  SOURCE_LABELS,
  UNSUPPORTED_THEMES,
  type MusicHome,
  type MusicSearchResult,
  type MusicSearchSource,
  type MusicStation,
  type MusicTrack,
  type PlayableItem,
} from "../lib/music-api";
import {
  addLocalFiles,
  isAudioFile,
  isLiked,
  listLocalTracks,
  readRecentItems,
  removeLocalTrack,
  subscribeLocalTracks,
  toggleLiked,
  useLikedItems,
  useRecentItems,
} from "../lib/music-library";
import { canDownload, downloadOf, downloadSong, removeDownload, useDownload, useDownloads } from "../lib/music-downloads";
import { addToQueue, currentItem, playNext, playQueue, playShuffled, togglePlay, useMusicPlayer } from "../lib/music-player";
import { listenSections } from "../lib/music-sections";
import { cleanSearchText } from "../lib/search-text";
import { glideBy, useDragScroll } from "../lib/use-drag-scroll";

export type MusicTab = "listen" | "search" | "library";


const trackItems = (tracks: MusicTrack[]): PlayableItem[] => tracks.map((track) => ({ kind: "track", track }));
const stationItems = (stations: MusicStation[]): PlayableItem[] => stations.map((station) => ({ kind: "station", station }));

/* ── Playing an item ───────────────────────────────────────────────────── */

function usePlayingId(): { id: string | null; playing: boolean } {
  const player = useMusicPlayer();
  const item = currentItem(player);
  return { id: item ? itemId(item) : null, playing: player.status === "playing" || player.status === "loading" };
}

/** Plays `items[index]`, or pauses it when it's the song already playing. */
function playOrToggle(items: PlayableItem[], index: number, playingId: string | null) {
  if (playingId && itemId(items[index]) === playingId) togglePlay();
  else playQueue(items, index);
}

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
  return (
    <ContextMenu
      x={at.x}
      y={at.y}
      label={`Options for ${itemTitle(item)}`}
      title={itemTitle(item)}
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
        ...(onRemove ? [{ label: "Remove from this device", icon: "delete" as const, onSelect: onRemove }] : []),
      ]}
    />
  );
}

function useItemMenu() {
  const [menu, setMenu] = useState<{ item: PlayableItem; at: ContextMenuPoint; onRemove?: () => void } | null>(null);
  const open = useCallback((item: PlayableItem, event: ReactMouseEvent, onRemove?: () => void) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ item, at: contextMenuPoint(event), onRemove });
  }, []);
  const element = menu ? <ItemMenu {...menu} onClose={() => setMenu(null)} /> : null;
  return { open, element };
}

function Equalizer() {
  return <span className="music-equalizer" aria-hidden="true"><span /><span /><span /></span>;
}

/* ── Lists and shelves ─────────────────────────────────────────────────── */

/* A section's sideways list registers here, so the section's header can
   page it with arrow buttons, as Home's shelves do. */
type Scroller = { ref: (node: HTMLElement | null) => void; onScroll: () => void };
const ScrollerContext = createContext<Scroller | null>(null);

function useShelfScroller() {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const box = useRef<HTMLElement | null>(null);
  box.current = node;
  const [edges, setEdges] = useState({ start: true, end: true });
  useDragScroll(box, Boolean(node));
  const measure = useCallback(() => {
    const element = box.current;
    if (!element) return;
    // RTL scrolls with negative offsets.
    const offset = Math.abs(element.scrollLeft);
    const start = offset <= 4;
    const end = offset + element.clientWidth >= element.scrollWidth - 4;
    setEdges((current) => (current.start === start && current.end === end ? current : { start, end }));
  }, []);
  useEffect(() => {
    if (!node) return;
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    for (const child of Array.from(node.children)) observer?.observe(child);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [node, measure]);
  const page = (direction: number) => {
    const element = box.current;
    if (!element) return;
    const rtl = getComputedStyle(element).direction === "rtl";
    glideBy(element, direction * (rtl ? -1 : 1) * element.clientWidth * 0.9);
  };
  const scroller: Scroller = { ref: setNode, onScroll: measure };
  return { scroller, edges, page, active: Boolean(node) };
}

function ShelfArrows({ title, edges, page }: { title: string; edges: { start: boolean; end: boolean }; page: (direction: number) => void }) {
  if (edges.start && edges.end) return null;
  return (
    <div className="rail-controls" role="group" aria-label={`Scroll ${title} shelf`}>
      <button className="rail-arrow start" type="button" aria-label={`Scroll ${title} left`} title={`Scroll ${title} left`} disabled={edges.start} onClick={() => page(-1)}>
        <Icon name="chevron-right" size={18} />
      </button>
      <button className="rail-arrow end" type="button" aria-label={`Scroll ${title} right`} title={`Scroll ${title} right`} disabled={edges.end} onClick={() => page(1)}>
        <Icon name="chevron-right" size={18} />
      </button>
    </div>
  );
}

/** How many rows a long list shows before "Show all". */
const ROWS_SHOWN = 8;

export function TrackRows({ items, numbered = false, columns = false, folded = false, onRemove }: {
  items: PlayableItem[];
  numbered?: boolean;
  /** Top Songs style: rows flow into columns that scroll sideways. */
  columns?: boolean;
  /** Shows the first rows with "Show all", so the next section stays in reach. */
  folded?: boolean;
  onRemove?: (item: PlayableItem) => void;
}) {
  const { id: playingId, playing } = usePlayingId();
  const menu = useItemMenu();
  const scroller = useContext(ScrollerContext);
  const downloads = useDownloads();
  const [open, setOpen] = useState(false);
  // One or two rows more are simply shown.
  const folds = folded && items.length > ROWS_SHOWN + 2;
  const shown = folds && !open ? items.slice(0, ROWS_SHOWN) : items;
  return (
    <>
      <ol
        className={`music-rows${columns ? " is-columns" : ""}`}
        ref={columns ? scroller?.ref : undefined}
        onScroll={columns ? scroller?.onScroll : undefined}
      >
        {shown.map((item, index) => {
          const current = itemId(item) === playingId;
          const track = item.kind === "track" ? item.track : null;
          const place = numbered && <span className="music-row-index">{current && playing ? <Equalizer /> : index + 1}</span>;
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
                {!columns && place}
                <span className="music-row-art-wrap">
                  <MusicArt src={itemArtwork(item)} icon={item.kind === "station" ? "radio" : "music"} className="music-row-art" round={item.kind === "station"} />
                  <span className="music-row-art-play" aria-hidden="true"><Icon name={current && playing ? "pause" : "play"} size={16} /></span>
                </span>
                {columns && place}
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
                {!columns && <span className="music-row-album" dir="auto">{track?.extra ?? track?.album ?? ""}</span>}
                {(!columns || track?.durationSeconds) && <span className="music-row-time">{track ? formatTime(track.durationSeconds) : "Live"}</span>}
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

export function Shelf({ items, round = false }: { items: PlayableItem[]; round?: boolean }) {
  const { id: playingId, playing } = usePlayingId();
  const menu = useItemMenu();
  const scroller = useContext(ScrollerContext);
  return (
    <>
      <div className="music-shelf" role="list" ref={scroller?.ref} onScroll={scroller?.onScroll}>
        {items.map((item, index) => {
          const current = itemId(item) === playingId;
          const track = item.kind === "track" ? item.track : null;
          return (
            <div role="listitem" key={itemId(item)} className={`music-tile${current ? " is-current" : ""}${round ? " is-round" : ""}`}>
              <button
                type="button"
                className="music-tile-button"
                aria-label={`${current && playing ? "Pause" : "Play"} ${itemTitle(item)}`}
                onClick={() => playOrToggle(items, index, playingId)}
                onContextMenu={(event) => menu.open(item, event)}
              >
                <span className="music-tile-art">
                  <MusicArt src={itemArtwork(item)} icon={item.kind === "station" ? "radio" : "music"} round={round} />
                  <span className="music-tile-play" aria-hidden="true"><Icon name={current && playing ? "pause" : "play"} size={20} /></span>
                  {track?.extra && <span className="music-tile-tag">{track.extra.split(" · ")[0]}</span>}
                </span>
                <span className="music-tile-title" dir="auto">{itemTitle(item)}</span>
                <span className="music-tile-subtitle" dir="auto">{track?.anime ?? itemSubtitle(item)}</span>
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
          <h2 title={title}>{title}</h2>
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

function SkeletonShelf() {
  return (
    <div className="music-shelf is-skeleton" aria-hidden="true">
      {Array.from({ length: 6 }, (_, index) => <span key={index} className="music-tile-skeleton" />)}
    </div>
  );
}

/** Holds the place of the Top songs columns. */
function SkeletonRows() {
  return (
    <div className="music-rows is-columns is-skeleton" aria-hidden="true">
      {Array.from({ length: 12 }, (_, index) => <span key={index} className="music-row-skeleton"><span /><span /></span>)}
    </div>
  );
}

function ErrorNote({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="music-empty" role="alert">
      <Icon name="warning" size={22} />
      <p>{message}</p>
      <button type="button" className="music-pill" onClick={onRetry}>Try again</button>
    </div>
  );
}

/** The Library tab has the rest. */
const LIKED_SHOWN = 20;

/* ── Listen Now ────────────────────────────────────────────────────────── */

function ListenNow({ onOpenLibrary }: { onOpenLibrary: () => void }) {
  const [state, setState] = useState<{ status: "loading" } | { status: "error"; message: string } | { status: "done"; home: MusicHome }>({ status: "loading" });
  // As they were when the page opened: starting a song must not move the shelves.
  const [recent] = useState(() => readRecentItems().map((entry) => entry.item));
  const liked = useLikedItems().map((entry) => entry.item);
  const load = useCallback((again = false) => {
    setState({ status: "loading" });
    (again ? refreshMusicHome() : musicHome()).then(
      (home) => setState({ status: "done", home }),
      (error) => setState({ status: "error", message: error instanceof Error ? error.message : String(error) }),
    );
  }, []);
  useEffect(() => load(), [load]);
  const retry = () => load(true);
  // For missing sources: the page that is already there stays while they are asked again.
  const [refreshing, setRefreshing] = useState(false);
  const refresh = () => {
    setRefreshing(true);
    refreshMusicHome()
      .then((home) => setState({ status: "done", home }), () => undefined)
      .finally(() => setRefreshing(false));
  };

  const sections = state.status === "done" ? listenSections(state.home) : [];
  const likedShelf = liked.length > 0 && (
    <Section
      title="Liked"
      action={(
        <>
          <button type="button" className="music-pill" aria-label="See all liked" onClick={onOpenLibrary}>See all</button>
          <PlayAll title="Liked" items={liked} />
        </>
      )}
    >
      <Shelf items={liked.slice(0, LIKED_SHOWN)} />
    </Section>
  );
  return (
    <>
      {recent.length > 0 && (
        <Section title="Recently played" action={<PlayAll title="Recently played" items={recent} />}>
          <Shelf items={recent} />
        </Section>
      )}
      {state.status === "loading" && (
        <>
          <Section title="Top songs"><SkeletonRows /></Section>
          <Section title="Anime themes"><SkeletonShelf /></Section>
        </>
      )}
      {state.status === "error" && likedShelf}
      {state.status === "error" && <ErrorNote message={`Music couldn't be loaded. ${state.message}`} onRetry={retry} />}
      {state.status === "done" && (
        <>
          {sections.map((section, index) => (
            <Fragment key={section.id}>
              <Section
                title={section.title}
                note={section.note}
                action={section.tracks.length > 0 ? <PlayAll title={section.title} items={trackItems(section.tracks)} /> : undefined}
              >
                {section.stations.length > 0
                  ? <Shelf items={stationItems(section.stations)} round />
                  : section.id === "top-tracks"
                    ? <TrackRows items={trackItems(section.tracks)} numbered columns />
                    : <Shelf items={trackItems(section.tracks)} />}
              </Section>
              {/* The person's own songs, between what charts and what to explore. */}
              {index === Math.min(1, sections.length - 1) && likedShelf}
            </Fragment>
          ))}
          {sections.length === 0 && likedShelf}
          {sections.length === 0
            ? <ErrorNote message="No music source is answering right now." onRetry={retry} />
            : <Unavailable sources={state.home.unavailable} onRetry={refresh} retrying={refreshing} />}
        </>
      )}
    </>
  );
}

/* ── Search ────────────────────────────────────────────────────────────── */

function SearchResults({ query, source }: { query: string; source: MusicSearchSource | "all" }) {
  const [state, setState] = useState<{ key: string; status: "loading" } | { key: string; status: "error"; message: string } | { key: string; status: "done"; result: MusicSearchResult } | null>(null);
  const text = cleanSearchText(query);
  const key = `${source}:${text}`;
  const load = useCallback(() => {
    if (!text) return;
    let current = true;
    setState({ key, status: "loading" });
    musicSearch(text, source === "all" ? undefined : source).then(
      (result) => { if (current) setState({ key, status: "done", result }); },
      (error) => { if (current) setState({ key, status: "error", message: error instanceof Error ? error.message : String(error) }); },
    );
    return () => {
      current = false;
    };
  }, [key, source, text]);
  useEffect(load, [load]);

  if (!text) {
    return (
      <div className="music-empty">
        <Icon name="search" size={26} />
        <p>Search songs, artists, anime openings and radio from the search field at the top, in Arabic or English.</p>
      </div>
    );
  }
  if (!state || state.key !== key || state.status === "loading") {
    return <Section title="Songs"><SkeletonShelf /></Section>;
  }
  if (state.status === "error") return <ErrorNote message={state.message} onRetry={() => load()} />;
  const { tracks, stations, unavailable } = state.result;
  const groups: { title: string; tracks: MusicTrack[] }[] = [
    { title: "Songs", tracks: tracks.filter((track) => track.source === "youtube") },
    { title: "Anime themes", tracks: tracks.filter((track) => track.source === "animethemes") },
    { title: "Audius", tracks: tracks.filter((track) => track.source === "audius") },
  ].filter((group) => group.tracks.length > 0);

  return (
    <>
      <Unavailable sources={unavailable} />
      {groups.map((group) => (
        <Section key={group.title} title={group.title}>
          <TrackRows items={trackItems(group.tracks)} folded={groups.length + (stations.length ? 1 : 0) > 1} />
        </Section>
      ))}
      {stations.length > 0 && (
        <Section title="Radio stations">
          <Shelf items={stationItems(stations)} round />
        </Section>
      )}
      {groups.length === 0 && stations.length === 0 && (
        <div className="music-empty">
          <Icon name="search" size={22} />
          <p>Nothing found for “<bdi>{text}</bdi>”.</p>
        </div>
      )}
    </>
  );
}

/* ── Library ───────────────────────────────────────────────────────────── */

/** "12 songs · 48 min" */
function collectionSummary(tracks: MusicTrack[]): string {
  const seconds = tracks.reduce((total, track) => total + (track.durationSeconds ?? 0), 0);
  const songs = `${tracks.length} ${tracks.length === 1 ? "song" : "songs"}`;
  if (seconds < 1) return songs;
  const minutes = Math.round(seconds / 60);
  const length = minutes >= 60
    ? `${Math.floor(minutes / 60)} hr ${minutes % 60} min`
    : minutes > 0 ? `${minutes} min` : `${Math.round(seconds)} sec`;
  return `${songs} · ${length}`;
}

const hasFiles = (event: DragEvent) => [...event.dataTransfer.types].includes("Files");

function LocalFiles() {
  const [tracks, setTracks] = useState<MusicTrack[] | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dropping, setDropping] = useState(false);
  const depth = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const refresh = () => listLocalTracks().then(setTracks, (reason) => {
      setTracks([]);
      setMessage({ text: reason instanceof Error ? reason.message : String(reason), error: true });
    });
    refresh();
    return subscribeLocalTracks(refresh);
  }, []);

  const add = (files: File[]) => {
    if (!files.length || busy) return;
    const songs = files.filter(isAudioFile);
    if (!songs.length) {
      setMessage({ text: "Those files aren't songs this app can play.", error: true });
      return;
    }
    setBusy(true);
    setMessage(null);
    addLocalFiles(songs)
      .then(({ added, duplicates }) => {
        const skipped = files.length - songs.length;
        const notes = [
          added ? `Added ${added} ${added === 1 ? "song" : "songs"}.` : "",
          duplicates ? `${duplicates} ${duplicates === 1 ? "was" : "were"} already here.` : "",
          skipped ? `${skipped} ${skipped === 1 ? "file isn't a song" : "files aren't songs"}.` : "",
        ].filter(Boolean);
        setMessage(notes.length ? { text: notes.join(" "), error: !added } : null);
      })
      .catch((reason) => setMessage({ text: reason instanceof Error ? reason.message : String(reason), error: true }))
      .finally(() => setBusy(false));
  };

  const items = tracks ? trackItems(tracks) : [];
  const drop: HTMLAttributes<HTMLElement> = {
    onDragEnter: (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth.current += 1;
      setDropping(true);
    },
    onDragOver: (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (event) => {
      if (!hasFiles(event)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (!depth.current) setDropping(false);
    },
    onDrop: (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth.current = 0;
      setDropping(false);
      add([...event.dataTransfer.files]);
    },
  };

  return (
    <Section
      title="On this device"
      note={tracks?.length ? collectionSummary(tracks) : undefined}
      className={`music-local${dropping ? " is-dropping" : ""}`}
      extra={drop}
      action={(
        <>
          <input
            ref={input}
            type="file"
            accept="audio/*,.mp3,.m4a,.aac,.flac,.wav,.ogg,.opus"
            multiple
            hidden
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = "";
              add(files);
            }}
          />
          {items.length > 1 && (
            <button type="button" className="music-pill" onClick={() => playShuffled(items)}>
              <Icon name="shuffle" size={14} /> Shuffle
            </button>
          )}
          {items.length > 0 && (
            <button type="button" className="music-pill is-accent" onClick={() => playQueue(items)}>
              <Icon name="play" size={14} /> Play
            </button>
          )}
          <button type="button" className="music-pill" disabled={busy} onClick={() => input.current?.click()}>
            <Icon name="plus" size={14} /> {busy ? "Adding…" : "Add files"}
          </button>
        </>
      )}
    >
      {message && (
        <p className={`music-local-note${message.error ? " is-error" : ""}`} role={message.error ? "alert" : "status"}>
          <Icon name={message.error ? "warning" : "check"} size={14} /> {message.text}
        </p>
      )}
      {items.length > 0 ? (
        <TrackRows items={items} numbered folded onRemove={(item) => void removeLocalTrack(itemId(item))} />
      ) : tracks ? (
        <button type="button" className="music-dropzone" disabled={busy} onClick={() => input.current?.click()}>
          <Icon name="folder-music" size={28} />
          <strong>{busy ? "Adding your songs…" : "Drop songs here or choose files"}</strong>
          <span>MP3, M4A, FLAC, WAV and OGG. Titles, artists and covers are read from the files.</span>
        </button>
      ) : null}
      {dropping && (
        <div className="music-drop-overlay" aria-hidden="true">
          <Icon name="plus" size={26} />
          <strong>Drop to add to this device</strong>
        </div>
      )}
    </Section>
  );
}

function Library() {
  const liked = useLikedItems();
  const recent = useRecentItems();
  const likedItems = liked.map((entry) => entry.item);
  return (
    <>
      <Section
        title="Liked"
        note={likedItems.length ? `${likedItems.length} ${likedItems.length === 1 ? "item" : "items"}` : undefined}
        action={likedItems.length > 0 ? (
          <>
            {likedItems.length > 1 && (
              <button type="button" className="music-pill" onClick={() => playShuffled(likedItems)}>
                <Icon name="shuffle" size={14} /> Shuffle
              </button>
            )}
            <button type="button" className="music-pill is-accent" onClick={() => playQueue(likedItems)}>
              <Icon name="play" size={14} /> Play
            </button>
          </>
        ) : undefined}
      >
        {likedItems.length ? <TrackRows items={likedItems} numbered folded /> : (
          <div className="music-empty is-inline">
            <Icon name="heart-outline" size={22} />
            <p>Songs and stations you like appear here.</p>
          </div>
        )}
      </Section>
      <LocalFiles />
      {recent.length > 0 && (
        <Section title="Recently played">
          <Shelf items={recent.map((entry) => entry.item)} />
        </Section>
      )}
    </>
  );
}

/* ── The page ──────────────────────────────────────────────────────────── */

/** Where the selected tab is, for the highlight that slides between them. */
function useTabHighlight(selected: string) {
  const ref = useRef<HTMLElement>(null);
  const [box, setBox] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    const measure = () => {
      const tab = nav.querySelector<HTMLElement>('[aria-current="page"]');
      const next = tab ? { left: tab.offsetLeft, width: tab.offsetWidth } : null;
      setBox((current) => (current?.left === next?.left && current?.width === next?.width ? current : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [selected]);
  return { ref, box };
}

export default function MusicScreen({
  tab,
  query,
  source,
  onNavigate,
}: {
  tab: MusicTab;
  query: string;
  source: MusicSearchSource | "all";
  onNavigate: (tab: MusicTab, query?: string, source?: MusicSearchSource | "all", replace?: boolean) => void;
}) {
  // Searching happens in the top bar's field; its results page has no tab.
  const tabs: { value: MusicTab; label: string; icon: IconName }[] = [
    { value: "listen", label: "Listen Now", icon: "play" },
    { value: "library", label: "Library", icon: "heart" },
  ];

  const highlight = useTabHighlight(tab);

  return (
    <div className="music-page">
      <header className="music-hero">
        <div className="music-hero-title">
          <h1>Music</h1>
        </div>
        <nav ref={highlight.ref} className="music-tabs" aria-label="Music">
          {highlight.box && <span className="music-tabs-highlight" aria-hidden="true" style={{ width: highlight.box.width, transform: `translateX(${highlight.box.left}px)` }} />}
          {tabs.map((item) => (
            <button
              key={item.value}
              type="button"
              aria-current={tab === item.value ? "page" : undefined}
              onClick={() => onNavigate(item.value)}
            >
              <Icon name={item.icon} size={14} /> <span>{item.label}</span>
            </button>
          ))}
        </nav>
      </header>

      {tab === "search" && cleanSearchText(query) && (
        <div className="music-results-head">
          <h2 title={cleanSearchText(query)}>Results for “<bdi>{cleanSearchText(query)}</bdi>”</h2>
          <span className="music-results-scope">{MUSIC_SEARCH_SOURCES.find((option) => option.value === source)?.label ?? "All music"}</span>
        </div>
      )}

      <div key={tab} className="music-content">
        {tab === "listen" && <ListenNow onOpenLibrary={() => onNavigate("library")} />}
        {tab === "search" && <SearchResults query={query} source={source} />}
        {tab === "library" && <Library />}
      </div>
    </div>
  );
}

