import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  itemId,
  itemSubtitle,
  itemTitle,
  musicSearch,
  SOURCE_LABELS,
  type MusicSearchResult,
  type MusicSearchSource,
  type PlayableItem,
} from "../lib/music-api";
import { playQueue } from "../lib/music-player";
import { cleanSearchText } from "../lib/search-text";
import { Icon } from "./Icon";
import { exits } from "../lib/motion";
import MusicArt from "./MusicArt";

/** Songs shown under the field while typing. */
export const MUSIC_SUGGESTION_LIMIT = 6;
/**
 * Typing pause before songs are looked up. Longer than the anime search's:
 * every YouTube search spends from a small daily quota. The results page
 * reuses the same (cached) answer, so pressing Enter costs nothing more.
 */
export const MUSIC_SUGGESTION_DELAY_MS = 450;
const MOVE_MS = 360;
const MOVE_EASING = "cubic-bezier(.32, .72, 0, 1)";

export type MusicSearchScope = MusicSearchSource | "all";

export const MUSIC_SEARCH_SOURCES: { value: MusicSearchScope; label: string }[] = [
  { value: "all", label: "All music" },
  { value: "youtube", label: "YouTube" },
  { value: "animethemes", label: "Anime themes" },
  { value: "audius", label: "Audius" },
  { value: "radio", label: "Radio" },
];

const scopeLabel = (scope: MusicSearchScope) =>
  MUSIC_SEARCH_SOURCES.find((option) => option.value === scope)?.label ?? "All music";

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

type Suggestions =
  | { key: string; status: "loading" }
  | { key: string; status: "success"; result: MusicSearchResult }
  | { key: string; status: "error" };

/** Songs first (YouTube's ahead of the rest), then stations. */
function suggestedItems(result: MusicSearchResult): PlayableItem[] {
  const tracks = [...result.tracks].sort((a, b) => Number(b.source === "youtube") - Number(a.source === "youtube"));
  return [
    ...tracks.map((track): PlayableItem => ({ kind: "track", track })),
    ...result.stations.map((station): PlayableItem => ({ kind: "station", station })),
  ];
}

function suggestionMeta(item: PlayableItem): string {
  if (item.kind === "station") return `Radio · ${itemSubtitle(item)}`;
  const kind = item.track.source === "animethemes" ? "Anime theme" : SOURCE_LABELS[item.track.source] ?? "Song";
  return `${itemSubtitle(item)} · ${kind}`;
}

/**
 * The top bar's search field on the Music page, the same field as the anime
 * search: focusing it lifts it over a blurred page, typing lists matching
 * songs and stations (choosing one plays it), and Enter or the first row
 * opens the results page. The button in the lifted field picks where to
 * search.
 */
export default function MusicSearchBox({
  query: shownQuery,
  source: shownSource,
  onSearch,
}: {
  /** The search on screen, if the results page is shown. */
  query: string;
  source: MusicSearchScope;
  onSearch: (text: string, source: MusicSearchScope) => void;
}) {
  const listId = useId();
  const menuId = useId();
  const input = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [value, setValue] = useState(shownQuery);
  const [active, setActive] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  const [scope, setScope] = useState<MusicSearchScope>(shownSource);
  const [menuOpen, setMenuOpen] = useState(false);
  const movedFrom = useRef<DOMRect | null>(null);
  const query = cleanSearchText(value);

  // Back and Forward change the search on screen: the field follows.
  useEffect(() => {
    if (!active) setValue(shownQuery);
  }, [shownQuery]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setScope(shownSource), [shownSource]);

  const setLifted = (lifted: boolean) => {
    if (lifted === active) return;
    movedFrom.current = form.current?.getBoundingClientRect() ?? null;
    setActive(lifted);
    setMenuOpen(false);
  };

  // FLIP, as the anime search: the field jumps, then glides from where it was.
  useLayoutEffect(() => {
    const node = form.current;
    const from = movedFrom.current;
    movedFrom.current = null;
    if (!node || !from || prefersReducedMotion() || typeof node.animate !== "function") return;
    const to = node.getBoundingClientRect();
    if (!to.width || (from.left === to.left && from.top === to.top && from.width === to.width)) return;
    const dx = active ? (from.left + from.width / 2) - (to.left + to.width / 2) : from.left - to.left;
    const dy = from.top - to.top;
    node.animate(
      [
        { translate: `${dx}px ${dy}px`, width: `${from.width}px` },
        { translate: "0px 0px", width: `${to.width}px` },
      ],
      { duration: MOVE_MS, easing: MOVE_EASING },
    );
  }, [active]);

  const wantsSongs = active && query.length >= 2;
  const suggestionKey = `${scope}\u0000${query}`;

  useEffect(() => {
    if (!wantsSongs) return;
    let current = true;
    const key = `${scope}\u0000${query}`;
    const timer = window.setTimeout(() => {
      setSuggestions({ key, status: "loading" });
      musicSearch(query, scope === "all" ? undefined : scope).then(
        (result) => { if (current) setSuggestions({ key, status: "success", result }); },
        () => { if (current) setSuggestions({ key, status: "error" }); },
      );
    }, MUSIC_SUGGESTION_DELAY_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [query, scope, wantsSongs]);

  const fresh = suggestions?.key === suggestionKey ? suggestions : null;
  const all = fresh?.status === "success" ? suggestedItems(fresh.result) : [];
  const songs = all.slice(0, MUSIC_SUGGESTION_LIMIT);
  const loading = wantsSongs && (!fresh || fresh.status === "loading");
  const showMenu = active && menuOpen;
  const showPanel = active && query.length > 0 && !showMenu;
  // Row 0 searches for the text; rows 1… play songs.
  const rowCount = showPanel ? 1 + songs.length : 0;

  useEffect(() => { setHighlighted(-1); }, [query, scope]);

  const close = () => {
    setLifted(false);
    setHighlighted(-1);
  };
  const leave = () => {
    close();
    input.current?.blur();
  };
  const runSearch = () => {
    if (!query) return;
    leave();
    onSearch(query, scope);
  };
  const play = (index: number) => {
    // The song plays with the rest of the suggestions queued after it.
    leave();
    playQueue(all, index);
  };
  const choose = (row: number) => {
    if (row <= 0) runSearch();
    else if (songs[row - 1]) play(row - 1);
  };
  const pickScope = (next: MusicSearchScope) => {
    setScope(next);
    setMenuOpen(false);
    input.current?.focus();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (highlighted > 0) choose(highlighted);
    else runSearch();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (showMenu) setMenuOpen(false);
      else leave();
      return;
    }
    if (!rowCount || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    event.preventDefault();
    setHighlighted((row) => {
      if (event.key === "ArrowDown") return row + 1 >= rowCount ? 0 : row + 1;
      return row <= 0 ? rowCount - 1 : row - 1;
    });
  };

  const rowId = (row: number) => `${listId}-row-${row}`;

  return (
    <>
      {active && (
        <div
          ref={exits.fade}
          className="search-scrim"
          aria-hidden="true"
          data-tauri-drag-region="false"
          onPointerDown={(event) => { event.preventDefault(); leave(); }}
        />
      )}
      {active && <div className="searchbox searchbox-placeholder" aria-hidden="true" />}
      <form
        ref={form}
        className={`searchbox is-music${active ? " is-active" : ""}`}
        role="search"
        aria-label="Music search"
        onSubmit={submit}
        onBlur={(event) => {
          if (!form.current?.contains(event.relatedTarget as Node | null)) close();
        }}
      >
        <input
          ref={input}
          value={value}
          dir="auto"
          role="combobox"
          aria-label="Search music"
          aria-autocomplete="list"
          aria-expanded={showPanel}
          aria-controls={showPanel ? listId : undefined}
          aria-activedescendant={showPanel && highlighted >= 0 ? rowId(highlighted) : undefined}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          placeholder="Search songs, artists, anime themes, radio…"
          onFocus={() => setLifted(true)}
          onPointerDown={() => setLifted(true)}
          onChange={(event) => {
            setLifted(true);
            setValue(event.target.value);
          }}
          onKeyDown={onKeyDown}
        />
        <button type="submit" aria-label="Search music">
          <Icon name="search" size={18} />
        </button>
        {active && (
          <button
            type="button"
            className={`searchbox-provider${scope !== "all" ? " is-picked" : ""}`}
            aria-label={`Search in: ${scopeLabel(scope)}`}
            aria-haspopup="menu"
            aria-expanded={showMenu}
            aria-controls={showMenu ? menuId : undefined}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span>{scopeLabel(scope)}</span>
            <Icon name="chevron-down" size={14} />
          </button>
        )}
        {showMenu && (
          <div
            ref={exits.menu}
            className="search-provider-menu"
            id={menuId}
            role="menu"
            aria-label="Search in"
            onPointerDown={(event) => event.preventDefault()}
          >
            {MUSIC_SEARCH_SOURCES.map((option) => (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={option.value === scope}
                className={`search-provider-option${option.value === scope ? " is-current" : ""}`}
                onClick={() => pickScope(option.value)}
              >
                <span className="search-provider-check" aria-hidden="true">
                  {option.value === scope && <Icon name="check" size={14} />}
                </span>
                <span className="search-provider-name">{option.label}</span>
              </button>
            ))}
          </div>
        )}
        {showPanel && (
          <div
            ref={exits.menu}
            className="search-suggestions"
            id={listId}
            role="listbox"
            aria-label="Music suggestions"
            aria-busy={loading}
            onPointerDown={(event) => event.preventDefault()}
          >
            <div
              id={rowId(0)}
              role="option"
              aria-selected={highlighted === 0}
              className={`search-suggestion is-query${highlighted === 0 ? " is-highlighted" : ""}`}
              onClick={runSearch}
              onPointerEnter={() => setHighlighted(0)}
            >
              <span className="search-suggestion-icon" aria-hidden="true"><Icon name="search" size={16} /></span>
              <span className="search-suggestion-text">
                Search for “<bdi>{query}</bdi>”
              </span>
            </div>
            {songs.map((item, index) => {
              const row = index + 1;
              return (
                <div
                  key={itemId(item)}
                  id={rowId(row)}
                  role="option"
                  aria-selected={highlighted === row}
                  aria-label={`Play ${itemTitle(item)} by ${itemSubtitle(item)}`}
                  className={`search-suggestion is-title is-song${highlighted === row ? " is-highlighted" : ""}`}
                  onClick={() => play(index)}
                  onPointerEnter={() => setHighlighted(row)}
                >
                  <span className="search-suggestion-poster is-square" aria-hidden="true">
                    <MusicArt src={item.kind === "track" ? item.track.artwork : item.station.artwork} icon={item.kind === "station" ? "radio" : "music"} round={item.kind === "station"} />
                    <span className="search-suggestion-play"><Icon name="play" size={14} /></span>
                  </span>
                  <span className="search-suggestion-copy">
                    <span className="search-suggestion-name" dir="auto">{itemTitle(item)}</span>
                    <span className="search-suggestion-meta" dir="auto">{suggestionMeta(item)}</span>
                  </span>
                </div>
              );
            })}
            {loading && songs.length === 0 && (
              <div className="search-suggestion-skeletons" aria-hidden="true">
                {Array.from({ length: 3 }, (_, index) => (
                  <span key={index} className="search-suggestion-skeleton" />
                ))}
              </div>
            )}
            {wantsSongs && fresh?.status === "success" && songs.length === 0 && (
              <p className="search-suggestion-note">No songs match yet. Press Enter to search.</p>
            )}
            {wantsSongs && fresh?.status === "error" && (
              <p className="search-suggestion-note">Songs could not be loaded. Press Enter to search.</p>
            )}
          </div>
        )}
      </form>
    </>
  );
}
