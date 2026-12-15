import { useEffect, useRef, useState, type FormEvent } from "react";
import { cleanSearchText } from "../lib/search-text";
import { Icon } from "./Icon";

/** Typing pause before the music results follow the field. */
export const MUSIC_SEARCH_DELAY_MS = 350;

/**
 * The top bar's search field on the Music page. It searches music, not
 * anime: results show live on the page below as you type, as in Music on
 * macOS, so it has no suggestion list and doesn't lift over the page.
 */
export default function MusicSearchBox({
  query,
  searching,
  onSearch,
}: {
  /** The search on screen. */
  query: string;
  /** Whether the search results are on screen (the first search pushes a page, later ones replace it). */
  searching: boolean;
  onSearch: (text: string, replace: boolean) => void;
}) {
  const [draft, setDraft] = useState(query);
  const input = useRef<HTMLInputElement>(null);
  const typed = useRef(false);
  // Back and Forward change the search on screen: the field follows.
  useEffect(() => {
    if (cleanSearchText(draft) !== cleanSearchText(query)) setDraft(query);
    typed.current = false;
  }, [query]);

  useEffect(() => {
    if (!typed.current) return;
    const text = cleanSearchText(draft);
    if (text === cleanSearchText(query)) return;
    if (!text && !searching) return;
    const timer = window.setTimeout(() => onSearch(text, searching), MUSIC_SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [draft, query, searching, onSearch]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = cleanSearchText(draft);
    if (text !== cleanSearchText(query) || !searching) onSearch(text, searching);
  };

  return (
    <form className="searchbox is-music" role="search" aria-label="Music search" onSubmit={submit}>
      <input
        ref={input}
        value={draft}
        dir="auto"
        type="search"
        aria-label="Search music"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        placeholder="Search songs, artists, anime themes, radio…"
        onChange={(event) => {
          typed.current = true;
          setDraft(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") input.current?.blur();
        }}
      />
      <button type="submit" aria-label="Search music">
        <Icon name="search" size={18} />
      </button>
    </form>
  );
}
