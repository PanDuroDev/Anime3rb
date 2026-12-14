import {
  useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent,
} from "react";
import { providerRegistry, search as searchTitles, type Card } from "../lib/api";
import { getSelectedProvider, subscribeProvider } from "../lib/provider-selection";
import type { ProviderEntry } from "../lib/providers";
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
  | { key: string; status: "loading" }
  | { key: string; status: "success"; items: Card[] }
  | { key: string; status: "error" };

/** Registered providers, read once and shared by every search field. */
let providerList: Promise<ProviderEntry[]> | null = null;
function loadProviders(): Promise<ProviderEntry[]> {
  providerList ??= providerRegistry().catch(() => {
    providerList = null;
    return [];
  });
  return providerList;
}

/** The provider name, or its id when this build does not know it. */
function providerName(id: string, providers: readonly ProviderEntry[]): string {
  return providers.find((entry) => entry.id === id)?.name ?? providerDefinition(id)?.name ?? id;
}

function suggestionMeta(card: Card): string {
  if (card.episode) return `Episode ${card.episode}`;
  const provider = providerDefinition(card.providerId ?? providerIdFromUrl(card.url));
  return provider?.name ?? "";
}

/**
 * The top bar's search field. Focusing it lifts the field over a blurred page
 * (the card menu's blur); typing lists matching titles with their posters.
 * Choosing a title opens it; Enter or the first row opens the results page.
 * The provider button in the lifted field searches another provider without
 * changing the one chosen in Settings.
 */
export default function SearchBox({
  value,
  provider: shownProvider,
  onChange,
  onSearch,
  onOpenTitle,
}: {
  value: string;
  /** The provider of the results page on screen, when it isn't the selected one. */
  provider?: string;
  onChange: (value: string) => void;
  onSearch: (text: string, provider?: string) => void;
  onOpenTitle: (url: string) => void;
}) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [active, setActive] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  const selectedProvider = useSyncExternalStore(subscribeProvider, getSelectedProvider, getSelectedProvider);
  const [providers, setProviders] = useState<ProviderEntry[]>([]);
  // A provider picked here, for this search only; `null` follows Settings.
  const [picked, setPicked] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const provider = picked ?? selectedProvider;
  // Where the field was just before it moved, so it can glide from there.
  const movedFrom = useRef<DOMRect | null>(null);
  const query = cleanSearchText(value);

  const setLifted = (lifted: boolean) => {
    if (lifted === active) return;
    movedFrom.current = form.current?.getBoundingClientRect() ?? null;
    setActive(lifted);
    setMenuOpen(false);
    // Each search starts from the provider on screen: the results page's,
    // or the one chosen in Settings.
    if (lifted) setPicked(shownProvider && shownProvider !== selectedProvider ? shownProvider : null);
  };

  useEffect(() => {
    if (!active) return;
    let current = true;
    void loadProviders().then((list) => { if (current) setProviders(list); });
    return () => { current = false; };
  }, [active]);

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
  const suggestionKey = `${provider}\u0000${query}`;

  useEffect(() => {
    if (!wantsTitles) return;
    let current = true;
    const key = `${provider}\u0000${query}`;
    const timer = window.setTimeout(() => {
      setSuggestions({ key, status: "loading" });
      searchTitles(query, provider).then(
        (items) => { if (current) setSuggestions({ key, status: "success", items }); },
        () => { if (current) setSuggestions({ key, status: "error" }); },
      );
    }, SUGGESTION_DELAY_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [query, provider, wantsTitles]);

  const fresh = suggestions?.key === suggestionKey ? suggestions : null;
  const found = fresh?.status === "success" ? fresh.items : [];
  // `null` while "Hide adult content" is still checking the found titles:
  // that is loading, not "no titles match".
  const visible = useVisibleCatalogItems(found);
  const titles = (visible ?? []).slice(0, SUGGESTION_LIMIT);
  const loading = wantsTitles && (!fresh || fresh.status === "loading" || visible === null);
  const canSwitch = active && providers.length > 1;
  const showMenu = canSwitch && menuOpen;
  const showPanel = active && query.length > 0 && !showMenu;
  // Row 0 searches for the text; rows 1… open titles.
  const rowCount = showPanel ? 1 + titles.length : 0;

  useEffect(() => { setHighlighted(-1); }, [query, provider]);

  const close = () => {
    setLifted(false);
    setHighlighted(-1);
  };
  const pickProvider = (id: string) => {
    setPicked(id === selectedProvider ? null : id);
    setMenuOpen(false);
    input.current?.focus();
  };
  const leave = () => {
    close();
    input.current?.blur();
  };
  const runSearch = () => {
    if (!query) return;
    leave();
    if (picked) onSearch(query, picked);
    else onSearch(query);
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
        {canSwitch && (
          <button
            type="button"
            className={`searchbox-provider${picked ? " is-picked" : ""}`}
            aria-label={`Search provider: ${providerName(provider, providers)}`}
            aria-haspopup="menu"
            aria-expanded={showMenu}
            aria-controls={showMenu ? menuId : undefined}
            // Keep focus in the field, so the search stays open.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span>{providerName(provider, providers)}</span>
            <Icon name="chevron-down" size={14} />
          </button>
        )}
        {showMenu && (
          <div
            className="search-provider-menu"
            id={menuId}
            role="menu"
            aria-label="Search provider"
            onPointerDown={(event) => event.preventDefault()}
          >
            {providers.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="menuitemradio"
                aria-checked={entry.id === provider}
                className={`search-provider-option${entry.id === provider ? " is-current" : ""}`}
                onClick={() => pickProvider(entry.id)}
              >
                <span className="search-provider-check" aria-hidden="true">
                  {entry.id === provider && <Icon name="check" size={14} />}
                </span>
                <span className="search-provider-name">{entry.name}</span>
                {entry.id === selectedProvider && <span className="search-provider-note">Default</span>}
              </button>
            ))}
          </div>
        )}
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
