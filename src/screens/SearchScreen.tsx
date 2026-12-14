import { useCallback, useEffect, useRef, useState } from "react";
import { search as searchTitles } from "../lib/api";
import type { Card } from "../lib/api";
import { createLatestRequest, type RequestState } from "../lib/request-lifecycle";
import { CardGrid, CardSkeletonGrid, ErrorState } from "../components/Catalog";
import { Icon } from "../components/Icon";
import { providerDefinition } from "../lib/provider-definitions";

export default function SearchScreen({
  query,
  provider,
  open,
}: {
  query: string;
  /** A provider picked in the search field; the selected one when absent. */
  provider?: string;
  open: (url: string) => void;
}) {
  const key = `${provider ?? ""}\u0000${query}`;
  const requests = useRef(createLatestRequest<Card[]>());
  const [result, setResult] = useState<{ key: string; state: RequestState<Card[]> }>({
    key,
    state: { status: "loading" },
  });
  const load = useCallback(
    () => (provider ? searchTitles(query, provider) : searchTitles(query)),
    [query, provider],
  );
  const publish = useCallback((state: RequestState<Card[]>) => {
    setResult({ key, state });
  }, [key]);
  const providerName = provider ? providerDefinition(provider)?.name ?? provider : null;
  const retry = useCallback(() => {
    void requests.current.run(load, publish);
  }, [load, publish]);

  useEffect(() => {
    void requests.current.run(load, publish);
    return () => requests.current.cancel();
  }, [load, publish]);

  // A changed query renders as loading immediately, before its effect starts.
  const state: RequestState<Card[]> = result.key === key
    ? result.state
    : { status: "loading" };

  return (
    <>
      {state.status === "loading" ? (
        <p className="sr-only" role="status">Loading results for {query}.</p>
      ) : state.status === "success" ? (
        <p className="sr-only" role="status" aria-live="polite">
          {state.data.length} {state.data.length === 1 ? "result" : "results"} found for {query}.
        </p>
      ) : null}
      <section className="results catalog-page search-page" aria-labelledby="search-results-heading" aria-busy={state.status === "loading"}>
      <div className="section-head">
        <h1 id="search-results-heading">
          Results for “<bdi>{query}</bdi>”{providerName && <span className="search-page-provider"> on {providerName}</span>}
        </h1>
        {state.status === "success" && state.data.length > 0 && (
          <span className="count">{state.data.length === 1 ? "1 result" : `${state.data.length} results`}</span>
        )}
      </div>
      {state.status === "loading" ? (
        <CardSkeletonGrid count={10} />
      ) : state.status === "error" ? (
        <ErrorState message={state.message} onRetry={retry} />
      ) : state.data.length === 0 ? (
        <div className="empty-state"><span className="empty-state-mark" aria-hidden="true"><Icon name="search" size={22} /></span><h2>No results found</h2><p>Try another title or check the spelling.</p></div>
      ) : (
        <CardGrid items={state.data} open={open} />
      )}
      </section>
    </>
  );
}

