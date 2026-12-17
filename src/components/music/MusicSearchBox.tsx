import { useEffect, useState } from "react";
import {
  itemId,
  itemSubtitle,
  itemTitle,
  musicSearch,
  SOURCE_LABELS,
  type MusicSearchResult,
  type MusicSearchSource,
  type PlayableItem,
} from "../../lib/music-api";
import { playQueue } from "../../lib/music-player";
import { cleanSearchText } from "../../lib/search-text";
import { Icon } from "../../ui/Icon";
import { SearchField, useSearchField } from "../../ui/SearchField";
import MusicArt from "./MusicArt";

/** Songs shown under the field while typing. */
export const MUSIC_SUGGESTION_LIMIT = 6;
/**
 * Typing pause before songs are looked up. Longer than the anime search's:
 * several sources are asked each time. The results page reuses the same
 * (cached) answer, so pressing Enter costs nothing more.
 */
export const MUSIC_SUGGESTION_DELAY_MS = 450;

export type MusicSearchScope = MusicSearchSource | "all";

export const MUSIC_SEARCH_SOURCES: { value: MusicSearchScope; label: string }[] = [
  { value: "all", label: "All music" },
  { value: "youtube", label: "YouTube" },
  { value: "animethemes", label: "Anime themes" },
  { value: "audius", label: "Audius" },
  { value: "radio", label: "Radio" },
];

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
 * The top bar's search field on the Music page: typing lists matching songs
 * and stations (choosing one plays it), and Enter or the first row opens the
 * results page. The button in the lifted field picks where to search.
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
  const field = useSearchField();
  const [value, setValue] = useState(shownQuery);
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  const [scope, setScope] = useState<MusicSearchScope>(shownSource);
  const query = cleanSearchText(value);

  // Back and Forward change the search on screen: the field follows.
  useEffect(() => {
    if (!field.active) setValue(shownQuery);
  }, [shownQuery]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setScope(shownSource), [shownSource]);

  const wantsSongs = field.active && query.length >= 2;
  const suggestionKey = `${scope}\u0000${query}`;

  useEffect(() => {
    if (!wantsSongs) return;
    let current = true;
    const key = suggestionKey;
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
  }, [query, scope, suggestionKey, wantsSongs]);

  const fresh = wantsSongs && suggestions?.key === suggestionKey ? suggestions : null;
  const all = fresh?.status === "success" ? suggestedItems(fresh.result) : [];
  const songs = all.slice(0, MUSIC_SUGGESTION_LIMIT);

  return (
    <SearchField
      field={field}
      className="is-music"
      value={value}
      query={query}
      formLabel="Music search"
      label="Search music"
      placeholder="Search songs, artists, anime themes, radio…"
      onChange={setValue}
      onSearch={() => onSearch(query, scope)}
      scopes={{
        label: "Search in",
        buttonLabel: "Search in",
        options: MUSIC_SEARCH_SOURCES,
        value: scope,
        everything: "all",
        onPick: setScope,
      }}
      suggestionsLabel="Music suggestions"
      suggestions={songs.map((item, index) => ({
        key: itemId(item),
        label: `Play ${itemTitle(item)} by ${itemSubtitle(item)}`,
        className: "is-song",
        squareArt: true,
        art: (
          <>
            <MusicArt src={item.kind === "track" ? item.track.artwork : item.station.artwork} icon={item.kind === "station" ? "radio" : "music"} round={item.kind === "station"} />
            <span className="search-suggestion-play"><Icon name="play" size={14} /></span>
          </>
        ),
        name: itemTitle(item),
        meta: suggestionMeta(item),
        // The song plays with the rest of the suggestions queued after it.
        onSelect: () => playQueue(all, index),
      }))}
      loading={wantsSongs && (!fresh || fresh.status === "loading")}
      note={fresh?.status === "error" ? "Songs could not be loaded. Press Enter to search."
        : fresh?.status === "success" && songs.length === 0 ? "No songs match yet. Press Enter to search." : null}
    />
  );
}
