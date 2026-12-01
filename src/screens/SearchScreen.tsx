import { useCallback, useEffect, useRef, useState } from "react";
import { search as searchTitles } from "../lib/api";
import type { Card } from "../lib/api";
import { createLatestRequest, type RequestState } from "../lib/request-lifecycle";
import { CardGrid, CardSkeletonGrid, ErrorState } from "../components/Catalog";

export default function SearchScreen({ query, open }: { query: string; open: (url: string) => void }) {
  const requests = useRef(createLatestRequest<Card[]>());
  const [result, setResult] = useState<{ key: string; state: RequestState<Card[]> }>({
    key: query,
    state: { status: "loading" },
  });
  const load = useCallback(() => searchTitles(query), [query]);
  const publish = useCallback((state: RequestState<Card[]>) => {
    setResult({ key: query, state });
  }, [query]);
  const retry = useCallback(() => {
    void requests.current.run(load, publish);
  }, [load, publish]);

  useEffect(() => {
    void requests.current.run(load, publish);
    return () => requests.current.cancel();
  }, [load, publish]);

  // A changed query renders as loading immediately, before its effect starts.
  const state: RequestState<Card[]> = result.key === query
    ? result.state
    : { status: "loading" };

  return (
    <section className="results">
      <div className="section-head">
        <h2>Results for “{query}”</h2>
        {state.status === "success" && <span className="count">{state.data.length}</span>}
      </div>
      {state.status === "loading" ? (
        <CardSkeletonGrid count={10} />
      ) : state.status === "error" ? (
        <ErrorState message={state.message} onRetry={retry} />
      ) : state.data.length === 0 ? (
        <div className="empty-state"><h2>No results found</h2><p>Try another title or check the spelling.</p></div>
      ) : (
        <CardGrid items={state.data} open={open} />
      )}
    </section>
  );
}

