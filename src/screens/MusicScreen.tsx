import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type HTMLAttributes } from "react";
import { Icon, type IconName } from "../ui/Icon";
import { trackItems, stationItems, TrackRows, Shelf, Section, PlayAll, Unavailable, SkeletonShelf, MusicNote, ErrorNote } from "../components/music/MusicLists";
import { MUSIC_SEARCH_SOURCES } from "../components/music/MusicSearchBox";
import {
  itemId,
  musicHome,
  musicSearch,
  refreshMusicHome,
  refreshMusicSearch,
  type MusicHome,
  type MusicSearchResult,
  type MusicSearchSource,
  type MusicTrack,
} from "../lib/music-api";
import {
  addLocalFiles,
  isAudioFile,
  listLocalTracks,
  readRecentItems,
  removeLocalTrack,
  subscribeLocalTracks,
  useLikedItems,
} from "../lib/music-library";
import { playQueue, playShuffled } from "../lib/music-player";
import { listenSections } from "../lib/music-sections";
import { cleanSearchText } from "../lib/search-text";
import { countOf, errorText } from "../lib/text";

export type MusicTab = "listen" | "search" | "library";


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
      (error) => setState({ status: "error", message: errorText(error) }),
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
          <Section title="Top songs"><SkeletonShelf /></Section>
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
                  : <Shelf items={trackItems(section.tracks)} ranked={section.id === "top-tracks"} />}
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
  const wanted = source === "all" ? undefined : source;
  /** `again`: "Try again", which also wakes YouTube's resting tools. */
  const load = useCallback((again = false) => {
    if (!text) return;
    let current = true;
    setState({ key, status: "loading" });
    (again ? refreshMusicSearch : musicSearch)(text, wanted).then(
      (result) => { if (current) setState({ key, status: "done", result }); },
      (error) => { if (current) setState({ key, status: "error", message: errorText(error) }); },
    );
    return () => {
      current = false;
    };
  }, [key, wanted, text]);
  useEffect(() => load(), [load]);
  // For a missing source: the results that are there stay while it is asked again.
  const [refreshing, setRefreshing] = useState(false);
  const refresh = () => {
    setRefreshing(true);
    refreshMusicSearch(text, wanted)
      .then((result) => setState((shown) => (shown?.key === key ? { key, status: "done", result } : shown)), () => undefined)
      .finally(() => setRefreshing(false));
  };

  if (!text) {
    return (
      <MusicNote icon="search" size={26}>Search songs, artists, anime openings and radio from the search field at the top, in Arabic or English.</MusicNote>
    );
  }
  if (!state || state.key !== key || state.status === "loading") {
    return <Section title="Songs"><SkeletonShelf /></Section>;
  }
  if (state.status === "error") return <ErrorNote message={state.message} onRetry={() => load(true)} />;
  const { tracks, stations, unavailable } = state.result;
  const groups: { title: string; tracks: MusicTrack[] }[] = [
    { title: "Songs", tracks: tracks.filter((track) => track.source === "youtube") },
    { title: "Anime themes", tracks: tracks.filter((track) => track.source === "animethemes") },
    { title: "Audius", tracks: tracks.filter((track) => track.source === "audius") },
  ].filter((group) => group.tracks.length > 0);

  return (
    <>
      <Unavailable sources={unavailable} onRetry={refresh} retrying={refreshing} />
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
        <MusicNote icon="search">Nothing found for “<bdi>{text}</bdi>”.</MusicNote>
      )}
    </>
  );
}

/* ── Library ───────────────────────────────────────────────────────────── */

/** "12 songs · 48 min" */
function collectionSummary(tracks: MusicTrack[]): string {
  const seconds = tracks.reduce((total, track) => total + (track.durationSeconds ?? 0), 0);
  const songs = countOf(tracks.length, "song");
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
      setMessage({ text: errorText(reason), error: true });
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
          added ? `Added ${countOf(added, "song")}.` : "",
          duplicates ? `${countOf(duplicates, "was", "were")} already here.` : "",
          skipped ? `${countOf(skipped, "file isn't a song", "files aren't songs")}.` : "",
        ].filter(Boolean);
        setMessage(notes.length ? { text: notes.join(" "), error: !added } : null);
      })
      .catch((reason) => setMessage({ text: errorText(reason), error: true }))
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
  // As it was when the tab opened, as on Listen Now: a song that starts moves
  // to the front, and the next tap in the same place would play another.
  const [recent] = useState(() => readRecentItems());
  const likedItems = liked.map((entry) => entry.item);
  return (
    <>
      <Section
        title="Liked"
        note={likedItems.length ? countOf(likedItems.length, "item") : undefined}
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
          <MusicNote icon="heart-outline" inline>Songs and stations you like appear here.</MusicNote>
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

