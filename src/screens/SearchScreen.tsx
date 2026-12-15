import { useMemo, useSyncExternalStore } from "react";
import type { Card } from "../lib/api";
import { CardGrid, CardSkeletonGrid, ErrorState } from "../components/Catalog";
import { Icon } from "../components/Icon";
import { getSelectedProvider, subscribeProvider } from "../lib/provider-selection";
import { groupCard, type SearchGroup } from "../lib/search-grouping";
import { providerProblem, useUnifiedSearch, type ProviderSearch } from "../lib/unified-search";
import { providerDisplayName } from "../lib/provider-definitions";
import { useRegisteredProviders, useSearchTargets } from "../lib/use-search-providers";

/** The providers a title was found on; the first opens with the title. */
function ResultSources({
  group,
  names,
  open,
}: {
  group: SearchGroup;
  names: ReadonlyMap<string, string>;
  open: (url: string) => void;
}) {
  const title = group.primary.card.name;
  return (
    <div className="card-sources" role="group" aria-label={`Providers for ${title}`}>
      {group.options.map((option) => {
        const name = names.get(option.providerId) ?? option.providerId;
        const primary = option === group.primary;
        return (
          <button
            key={option.providerId + option.card.url}
            type="button"
            className={`card-source${primary ? " is-primary" : ""}`}
            aria-label={`Open ${title} on ${name}`}
            title={option.card.name === title ? `Open on ${name}` : `${option.card.name} · ${name}`}
            onClick={() => open(option.card.url)}
          >
            {name}
          </button>
        );
      })}
    </div>
  );
}

/** One line per provider that failed, with a retry; nothing when all is well. */
function ProviderNotices({
  failed,
  retry,
}: {
  failed: readonly ProviderSearch[];
  retry: (providerId?: string) => void;
}) {
  if (failed.length === 0) return null;
  return (
    <div className="search-provider-notices" role="status">
      {failed.map((provider) => (
        <p key={provider.providerId} className="search-provider-notice">
          <Icon name="warning" size={14} />
          <span>{providerProblem(provider)}</span>
          <button type="button" className="search-provider-retry" onClick={() => retry(provider.providerId)}>
            Retry
          </button>
        </p>
      ))}
    </div>
  );
}

export default function SearchScreen({
  query,
  provider,
  open,
}: {
  query: string;
  /** A provider picked in the search field. Absent, every provider switched on in Settings is searched. */
  provider?: string;
  open: (url: string) => void;
}) {
  const registered = useRegisteredProviders();
  const targets = useSearchTargets(provider);
  const preferredProvider = useSyncExternalStore(subscribeProvider, getSelectedProvider, getSelectedProvider);
  const search = useUnifiedSearch(query, targets, { preferredProvider });
  const { groups, providers, failed, done, retry } = search;
  const multiple = (targets?.length ?? 0) > 1;

  const names = useMemo(
    () => new Map(providers.map((entry) => [entry.providerId, entry.name])),
    [providers],
  );
  const cards = useMemo(() => groups.map(groupCard), [groups]);
  const groupByUrl = useMemo(
    () => new Map(groups.map((group) => [group.primary.card.url, group])),
    [groups],
  );
  const footer = multiple
    ? (card: Card) => {
      const group = groupByUrl.get(card.url);
      return group ? <ResultSources group={group} names={names} open={open} /> : null;
    }
    : undefined;

  const loading = targets === null || (!done && groups.length === 0);
  const everyProviderFailed = done && providers.length > 0 && failed.length === providers.length;
  const pending = providers.filter((entry) => entry.state.status === "loading");
  const pickedName = provider ? providerDisplayName(provider, registered ?? []) : null;
  const errorMessage = failed.length === 1 && failed[0].state.status === "error"
    ? failed[0].state.message
    : failed.map(providerProblem).join(" ");

  return (
    <>
      {loading ? (
        <p className="sr-only" role="status">Loading results for {query}.</p>
      ) : done && !everyProviderFailed ? (
        <p className="sr-only" role="status" aria-live="polite">
          {groups.length} {groups.length === 1 ? "result" : "results"} found for {query}.
        </p>
      ) : null}
      <section className="results catalog-page search-page" aria-labelledby="search-results-heading" aria-busy={!done}>
      <div className="section-head">
        <h1 id="search-results-heading">
          Results for “<bdi>{query}</bdi>”
          {pickedName && <span className="search-page-provider"> on {pickedName}</span>}
          {multiple && <span className="search-page-provider"> across {providers.length} providers</span>}
        </h1>
        {groups.length > 0 && (
          <span className="count">{groups.length === 1 ? "1 result" : `${groups.length} results`}</span>
        )}
      </div>
      {multiple && !loading && pending.length > 0 && (
        <p className="search-provider-pending" aria-live="polite">
          Still searching {pending.map((entry) => entry.name).join(", ")}…
        </p>
      )}
      {!everyProviderFailed && <ProviderNotices failed={failed} retry={retry} />}
      {loading ? (
        <CardSkeletonGrid count={10} />
      ) : everyProviderFailed ? (
        <ErrorState message={errorMessage} onRetry={() => retry()} />
      ) : groups.length === 0 ? (
        done ? (
          <div className="empty-state"><span className="empty-state-mark" aria-hidden="true"><Icon name="search" size={22} /></span><h2>No results found</h2><p>Try another title or check the spelling.</p></div>
        ) : null
      ) : (
        <CardGrid items={cards} open={open} footer={footer} />
      )}
      </section>
    </>
  );
}
