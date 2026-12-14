import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { search as searchTitles, type Card } from "../lib/api";
import { providerIdFromUrl } from "../lib/media-identity";
import { providerDefinition } from "../lib/provider-definitions";
import { cleanSearchText } from "../lib/search-text";
import { Icon } from "./Icon";
import { Img } from "./Img";
import { useVisibleCatalogItems } from "./Catalog";

/** Titles shown under the field while typing. */
export const SUGGESTION_LIMIT = 6;
/** Typing pause before titles are looked up. */
export const SUGGESTION_DELAY_MS = 280;
/** The field's glide between the top bar and the top centre. */
const MOVE_MS = 360;
/** macOS-like deceleration, with no overshoot. */
const MOVE_EASING = "cubic-bezier(.32, .72, 0, 1)";

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

type Suggestions =
  | { query: string; status: "loading" }
  | { query: string; status: "success"; items: Card[] }
  | { query: string; status: "error" };

function suggestionMeta(card: Card): string {
  if (card.episode) return `Episode ${card.episode}`;
  const provider = providerDefinition(card.providerId ?? providerIdFromUrl(card.url));
  return provider?.name ?? "";
}

/**
 * The top bar's search field. Focusing it lifts the field over a blurred page
 * (the card menu's blur); typing lists matching titles with their posters.
 * Choosing a title opens it; Enter or the first row opens the results page.
 */
export default function SearchBox({
  value,
  onChange,
  onSearch,
  onOpenTitle,
}: {
  value: string;
  onChange: (value: string) => void;
  onSearch: (text: string) => void;
  onOpenTitle: (url: string) => void;
}) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [active, setActive] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  // Where the field was just before it moved, so it can glide from there.
  const movedFrom = useRef<DOMRect | null>(null);
  const query = cleanSearchText(value);

  const setLifted = (lifted: boolean) => {
    if (lifted === active) return;
    movedFrom.current = form.current?.getBoundingClientRect() ?? null;
    setActive(lifted);
  };

  // FLIP: the field jumps to its new place, then glides there from the old
  // one. Lifted, it stays centred while it widens; back in the bar, its
  // leading edge stays put.
  useLayoutEffect(() => {
    const node = form.current;
    const from = movedFrom.current;
    movedFrom.current = null;
    if (!node || !from || prefersReducedMotion() || typeof node.animate !== "function") return;
    const to = node.getBoundingClientRect();
    if (!to.width || (from.left === to.left && from.top === to.top && from.width === to.width)) return;
    const dx = active
      ? (from.left + from.width / 2) - (to.left + to.width / 2)
      : from.left - to.left;
    const dy = from.top - to.top;
    node.animate(
      [
        { translate: `${dx}px ${dy}px`, width: `${from.width}px` },
        { translate: "0px 0px", width: `${to.width}px` },
      ],
      { duration: MOVE_MS, easing: MOVE_EASING },
    );
  }, [active]);
  const wantsTitles = active && query.length >= 2;

  useEffect(() => {
    if (!wantsTitles) return;
    let current = true;
    const timer = window.setTimeout(() => {
      setSuggestions({ query, status: "loading" });
      searchTitles(query).then(
        (items) => { if (current) setSuggestions({ query, status: "success", items }); },
        () => { if (current) setSuggestions({ query, status: "error" }); },
      );
    }, SUGGESTION_DELAY_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [query, wantsTitles]);

  const fresh = suggestions?.query === query ? suggestions : null;
  const found = fresh?.status === "success" ? fresh.items : [];
  // `null` while "Hide adult content" is still checking the found titles:
  // that is loading, not "no titles match".
  const visible = useVisibleCatalogItems(found);
  const titles = (visible ?? []).slice(0, SUGGESTION_LIMIT);
  const loading = wantsTitles && (!fresh || fresh.status === "loading" || visible === null);
  const showPanel = active && query.length > 0;
  // Row 0 searches for the text; rows 1… open titles.
  const rowCount = showPanel ? 1 + titles.length : 0;

  useEffect(() => { setHighlighted(-1); }, [query]);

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
    onSearch(query);
  };
  const openTitle = (card: Card) => {
    leave();
    onOpenTitle(card.url);
  };
  const choose = (row: number) => {
    if (row <= 0) runSearch();
    else if (titles[row - 1]) openTitle(titles[row - 1]);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (highlighted > 0) choose(highlighted);
    else runSearch();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      leave();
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
          className="search-scrim"
          aria-hidden="true"
          data-tauri-drag-region="false"
          onPointerDown={(event) => { event.preventDefault(); leave(); }}
        />
      )}
      {active && <div className="searchbox searchbox-placeholder" aria-hidden="true" />}
      <form
        ref={form}
        className={`searchbox${active ? " is-active" : ""}`}
        role="search"
        aria-label="Anime search"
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
          aria-label="Search"
          aria-autocomplete="list"
          aria-expanded={showPanel}
          aria-controls={showPanel ? listId : undefined}
          aria-activedescendant={showPanel && highlighted >= 0 ? rowId(highlighted) : undefined}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          placeholder="Search anime, movies, series…"
          onFocus={() => setLifted(true)}
          onPointerDown={() => setLifted(true)}
          onChange={(event) => {
            setLifted(true);
            onChange(event.target.value);
          }}
          onKeyDown={onKeyDown}
        />
        <button type="submit" aria-label="Search">
          <Icon name="search" size={18} />
        </button>
        {showPanel && (
          <div
            className="search-suggestions"
            id={listId}
            role="listbox"
            aria-label="Search suggestions"
            aria-busy={loading}
            // Keep focus in the field while a row is pressed.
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
            {titles.map((card, index) => {
              const row = index + 1;
              const meta = suggestionMeta(card);
              return (
                <div
                  key={card.url}
                  id={rowId(row)}
                  role="option"
                  aria-selected={highlighted === row}
                  className={`search-suggestion is-title${highlighted === row ? " is-highlighted" : ""}`}
                  onClick={() => openTitle(card)}
                  onPointerEnter={() => setHighlighted(row)}
                >
                  <span className="search-suggestion-poster" aria-hidden="true">
                    <Img src={card.image} />
                  </span>
                  <span className="search-suggestion-copy">
                    <span className="search-suggestion-name" dir="auto">{card.name}</span>
                    {meta && <span className="search-suggestion-meta">{meta}</span>}
                  </span>
                </div>
              );
            })}
            {loading && titles.length === 0 && (
              <div className="search-suggestion-skeletons" aria-hidden="true">
                {Array.from({ length: 3 }, (_, index) => (
                  <span key={index} className="search-suggestion-skeleton" />
                ))}
              </div>
            )}
            {wantsTitles && fresh?.status === "success" && !loading && titles.length === 0 && (
              <p className="search-suggestion-note">No titles match yet. Press Enter to search.</p>
            )}
            {wantsTitles && fresh?.status === "error" && (
              <p className="search-suggestion-note">Titles could not be loaded. Press Enter to search.</p>
            )}
          </div>
        )}
      </form>
    </>
  );
}
