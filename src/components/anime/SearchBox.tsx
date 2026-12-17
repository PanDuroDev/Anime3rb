import { useEffect, useState, useSyncExternalStore } from "react";
import type { Card } from "../../lib/api";
import { getSelectedProvider, subscribeProvider } from "../../lib/provider-selection";
import { providerDisplayName } from "../../lib/provider-definitions";
import { groupCard, type SearchGroup } from "../../lib/search-grouping";
import { cleanSearchText } from "../../lib/search-text";
import { SUGGESTION_TIMEOUT_MS, useUnifiedSearch } from "../../lib/unified-search";
import { useRegisteredProviders, useSearchTargets } from "../../lib/use-search-providers";
import { SearchField, useSearchField } from "../../ui/SearchField";
import { Img } from "../Img";
import { useVisibleCatalogItems } from "./Catalog";

/** Titles shown under the field while typing. */
export const SUGGESTION_LIMIT = 6;
/** Typing pause before titles are looked up. */
export const SUGGESTION_DELAY_MS = 280;

/** Label of the menu entry that searches every provider switched on in Settings. */
const ALL_PROVIDERS = "All providers";

/** Episode number, then every provider the title was found on. */
function suggestionMeta(card: Card, group: SearchGroup | undefined, names: ReadonlyMap<string, string>): string {
  const providers = group?.options.map((option) => names.get(option.providerId) ?? option.providerId) ?? [];
  return [card.episode ? `Episode ${card.episode}` : "", ...providers].filter(Boolean).join(" · ");
}

/**
 * The top bar's anime search. Typing lists matching titles with their posters.
 * Choosing a title opens it; Enter or the first row opens the results page.
 * Search looks in every provider switched on in Settings at once, and each
 * title says which providers have it. The provider button in the lifted
 * field narrows one search to a single provider.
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
  const selectedProvider = useSyncExternalStore(subscribeProvider, getSelectedProvider, getSelectedProvider);
  const providers = useRegisteredProviders() ?? [];
  // A provider picked here, for this search only; `null` searches every
  // provider switched on in Settings.
  const [picked, setPicked] = useState<string | null>(null);
  // Each search starts from the results page on screen: its one provider, or every provider.
  const field = useSearchField({ onLift: () => setPicked(shownProvider ?? null) });
  const targets = useSearchTargets(picked ?? undefined);
  // The text titles were last looked up for, set after a pause in typing.
  const [lookup, setLookup] = useState("");
  const query = cleanSearchText(value);
  const wantsTitles = field.active && query.length >= 2;

  useEffect(() => {
    if (!wantsTitles) return;
    const timer = window.setTimeout(() => setLookup(query), SUGGESTION_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [query, wantsTitles]);

  const fresh = wantsTitles && lookup === query;
  const suggestions = useUnifiedSearch(lookup, targets, {
    enabled: fresh,
    timeoutMs: SUGGESTION_TIMEOUT_MS,
    preferredProvider: selectedProvider,
  });
  const names = new Map(suggestions.providers.map((entry) => [entry.providerId, entry.name]));
  const groups = fresh ? suggestions.groups : [];
  const found = groups.map(groupCard);
  const groupByUrl = new Map(groups.map((group) => [group.primary.card.url, group]));
  // `null` while "Hide adult content" is still checking the found titles:
  // that is loading, not "no titles match".
  const visible = useVisibleCatalogItems(found);
  const titles = (visible ?? []).slice(0, SUGGESTION_LIMIT);
  const failed = fresh && suggestions.done && suggestions.providers.length > 0 &&
    suggestions.failed.length === suggestions.providers.length;
  const loading = wantsTitles && (!fresh || targets === null || (!suggestions.done && found.length === 0) || visible === null);

  return (
    <SearchField<string | null>
      field={field}
      value={value}
      query={query}
      formLabel="Anime search"
      label="Search"
      placeholder="Search anime, movies, series…"
      onChange={onChange}
      onSearch={() => (picked ? onSearch(query, picked) : onSearch(query))}
      scopes={providers.length > 1 ? {
        label: "Search provider",
        buttonLabel: "Search provider",
        options: [{ value: null, label: ALL_PROVIDERS }, ...providers.map(({ id, name }) => ({ value: id, label: name }))],
        value: picked,
        valueLabel: picked ? providerDisplayName(picked, providers) : ALL_PROVIDERS,
        everything: null,
        onPick: setPicked,
      } : undefined}
      suggestionsLabel="Search suggestions"
      suggestions={titles.map((card) => ({
        key: card.url,
        art: <Img src={card.image} />,
        name: card.name,
        meta: suggestionMeta(card, groupByUrl.get(card.url), names),
        onSelect: () => onOpenTitle(card.url),
      }))}
      loading={loading}
      note={!wantsTitles ? null
        : failed ? "Titles could not be loaded. Press Enter to search."
        : titles.length === 0 ? "No titles match yet. Press Enter to search." : null}
    />
  );
}
