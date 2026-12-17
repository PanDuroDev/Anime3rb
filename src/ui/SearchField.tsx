import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { canMove, EASE, exits } from "../lib/motion";
import { Icon } from "./Icon";

/** The field's glide between the top bar and the top centre. */
const MOVE_MS = 360;

/**
 * Whether the field is lifted over the page, and moving it there and back.
 * Kept apart from `SearchField`, because what to suggest depends on it.
 */
export function useSearchField({ onLift }: { onLift?: () => void } = {}) {
  const input = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [active, setActive] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  // Where the field was just before it moved, so it can glide from there.
  const movedFrom = useRef<DOMRect | null>(null);

  const setLifted = (lifted: boolean) => {
    if (lifted === active) return;
    movedFrom.current = form.current?.getBoundingClientRect() ?? null;
    setActive(lifted);
    setMenuOpen(false);
    if (lifted) onLift?.();
  };

  // FLIP: the field jumps to its new place, then glides there from the old
  // one. Lifted, it stays centred while it widens; back in the bar, its
  // leading edge stays put.
  useLayoutEffect(() => {
    const node = form.current;
    const from = movedFrom.current;
    movedFrom.current = null;
    if (!node || !from || !canMove()) return;
    const to = node.getBoundingClientRect();
    if (!to.width || (from.left === to.left && from.top === to.top && from.width === to.width)) return;
    const dx = active
      ? (from.left + from.width / 2) - (to.left + to.width / 2)
      : from.left - to.left;
    node.animate(
      [
        { translate: `${dx}px ${from.top - to.top}px`, width: `${from.width}px` },
        { translate: "0px 0px", width: `${to.width}px` },
      ],
      { duration: MOVE_MS, easing: EASE },
    );
  }, [active]);

  const close = () => {
    setLifted(false);
    setHighlighted(-1);
  };
  const leave = () => {
    close();
    input.current?.blur();
  };
  return { input, form, active, menuOpen, setMenuOpen, highlighted, setHighlighted, setLifted, close, leave };
}

export type SearchSuggestion = {
  key: string;
  art: ReactNode;
  name: string;
  meta?: string;
  /** Read out instead of the row's own words. */
  label?: string;
  className?: string;
  squareArt?: boolean;
  onSelect: () => void;
};

/** Where to search, picked from a menu in the lifted field. */
export type SearchScopes<Scope> = {
  /** Names the menu. */
  label: string;
  buttonLabel: string;
  options: readonly { value: Scope; label: string }[];
  value: Scope;
  /** The picked scope's name, for one that may be missing from `options`. */
  valueLabel?: string;
  /** The scope that isn't a choice of its own, such as "all". */
  everything: Scope;
  onPick: (value: Scope) => void;
};

/**
 * The top bar's search field. Focusing it lifts it over a blurred page;
 * typing lists suggestions under it. The first row, or Enter, searches for
 * the text itself; the arrow keys move through the rows.
 */
export function SearchField<Scope extends string | null>({
  field, value, query, className = "", formLabel, label, placeholder, onChange, onSearch, scopes, suggestionsLabel, suggestions, loading, note,
}: {
  field: ReturnType<typeof useSearchField>;
  /** The typed text, and the same text cleaned up for searching. */
  value: string;
  query: string;
  className?: string;
  formLabel: string;
  label: string;
  placeholder: string;
  onChange: (value: string) => void;
  onSearch: () => void;
  scopes?: SearchScopes<Scope>;
  suggestionsLabel: string;
  suggestions: SearchSuggestion[];
  loading: boolean;
  /** Said under the rows when there are no suggestions. */
  note?: string | null;
}) {
  const listId = useId();
  const menuId = useId();
  const { input, form, active, menuOpen, setMenuOpen, highlighted, setHighlighted, setLifted, close, leave } = field;
  const showMenu = active && menuOpen && Boolean(scopes);
  const showPanel = active && query.length > 0 && !showMenu;
  // Row 0 searches for the text; the rows after it are the suggestions.
  const rowCount = showPanel ? 1 + suggestions.length : 0;
  const rowId = (row: number) => `${listId}-row-${row}`;
  const scopeName = scopes?.valueLabel ?? scopes?.options.find((option) => option.value === scopes.value)?.label;

  useEffect(() => { setHighlighted(-1); }, [query, scopes?.value, setHighlighted]);

  const runSearch = () => {
    if (!query) return;
    leave();
    onSearch();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const chosen = suggestions[highlighted - 1];
    if (chosen) select(chosen);
    else runSearch();
  };
  const select = (suggestion: SearchSuggestion) => {
    leave();
    suggestion.onSelect();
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
  // A press on the menu or a row must not take the focus out of the field.
  const keepFocus = { onPointerDown: (event: { preventDefault: () => void }) => event.preventDefault() };
  const rowProps = (row: number, kind: string) => ({
    id: rowId(row),
    role: "option",
    "aria-selected": highlighted === row,
    className: `search-suggestion ${kind}${highlighted === row ? " is-highlighted" : ""}`,
    onPointerEnter: () => setHighlighted(row),
  });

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
        className={["searchbox", className, active && "is-active"].filter(Boolean).join(" ")}
        role="search"
        aria-label={formLabel}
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
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded={showPanel}
          aria-controls={showPanel ? listId : undefined}
          aria-activedescendant={showPanel && highlighted >= 0 ? rowId(highlighted) : undefined}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          placeholder={placeholder}
          onFocus={() => setLifted(true)}
          onPointerDown={() => setLifted(true)}
          onChange={(event) => {
            setLifted(true);
            onChange(event.target.value);
          }}
          onKeyDown={onKeyDown}
        />
        <button type="submit" aria-label={label}>
          <Icon name="search" size={18} />
        </button>
        {active && scopes && (
          <button
            type="button"
            className={`searchbox-provider${scopes.value !== scopes.everything ? " is-picked" : ""}`}
            aria-label={`${scopes.buttonLabel}: ${scopeName}`}
            aria-haspopup="menu"
            aria-expanded={showMenu}
            aria-controls={showMenu ? menuId : undefined}
            {...keepFocus}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span>{scopeName}</span>
            <Icon name="chevron-down" size={14} />
          </button>
        )}
        {showMenu && scopes && (
          <div ref={exits.menu} className="search-provider-menu" id={menuId} role="menu" aria-label={scopes.label} {...keepFocus}>
            {scopes.options.map((option) => (
              <button
                key={option.value ?? ""}
                type="button"
                role="menuitemradio"
                aria-checked={option.value === scopes.value}
                className={`search-provider-option${option.value === scopes.value ? " is-current" : ""}`}
                onClick={() => {
                  scopes.onPick(option.value);
                  setMenuOpen(false);
                  input.current?.focus();
                }}
              >
                <span className="search-provider-check" aria-hidden="true">
                  {option.value === scopes.value && <Icon name="check" size={14} />}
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
            aria-label={suggestionsLabel}
            aria-busy={loading}
            {...keepFocus}
          >
            <div {...rowProps(0, "is-query")} onClick={runSearch}>
              <span className="search-suggestion-icon" aria-hidden="true"><Icon name="search" size={16} /></span>
              <span className="search-suggestion-text">
                Search for “<bdi>{query}</bdi>”
              </span>
            </div>
            {suggestions.map((suggestion, index) => (
              <div
                key={suggestion.key}
                {...rowProps(index + 1, `is-title ${suggestion.className ?? ""}`.trim())}
                aria-label={suggestion.label}
                onClick={() => select(suggestion)}
              >
                <span className={`search-suggestion-poster${suggestion.squareArt ? " is-square" : ""}`} aria-hidden="true">{suggestion.art}</span>
                <span className="search-suggestion-copy">
                  <span className="search-suggestion-name" dir="auto">{suggestion.name}</span>
                  {suggestion.meta && <span className="search-suggestion-meta" dir="auto">{suggestion.meta}</span>}
                </span>
              </div>
            ))}
            {loading && suggestions.length === 0 && (
              <div className="search-suggestion-skeletons" aria-hidden="true">
                {Array.from({ length: 3 }, (_, index) => <span key={index} className="search-suggestion-skeleton" />)}
              </div>
            )}
            {!loading && note && <p className="search-suggestion-note">{note}</p>}
          </div>
        )}
      </form>
    </>
  );
}
