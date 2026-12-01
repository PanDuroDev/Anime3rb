import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { browse } from "../lib/api";
import type { Card } from "../lib/api";
import { createLatestRequest, type RequestState } from "../lib/request-lifecycle";
import { CardGrid, CardSkeletonGrid, ErrorState } from "../components/Catalog";

export default function BrowseScreen({
  page,
  open,
  onPage,
}: {
  page: number;
  open: (url: string) => void;
  onPage: (page: number) => void;
}) {
  const requests = useRef(createLatestRequest<Card[]>());
  const [result, setResult] = useState<{ key: number; state: RequestState<Card[]> }>({
    key: page,
    state: { status: "loading" },
  });
  const load = useCallback(() => browse(page), [page]);
  const publish = useCallback((state: RequestState<Card[]>) => {
    setResult({ key: page, state });
  }, [page]);
  const retry = useCallback(() => {
    void requests.current.run(load, publish);
  }, [load, publish]);

  useEffect(() => {
    void requests.current.run(load, publish);
    return () => requests.current.cancel();
  }, [load, publish]);

  const state: RequestState<Card[]> = result.key === page
    ? result.state
    : { status: "loading" };
  const canAdvance = state.status === "success" && state.data.length > 0;

  return (
    <>
      {state.status === "loading" ? (
        <p className="sr-only" role="status">Loading anime page {page}.</p>
      ) : state.status === "success" ? (
        <p className="sr-only" role="status" aria-live="polite">
          {state.data.length} {state.data.length === 1 ? "title" : "titles"} loaded on page {page}.
        </p>
      ) : null}
      <section className="results" aria-labelledby="browse-heading" aria-busy={state.status === "loading"}>
      <div className="section-head browse-head">
        <h1 id="browse-heading">All anime</h1>
        <div className="rail-controls" role="group" aria-label="Browse page navigation">
          <button
            className="rail-arrow start"
            type="button"
            aria-label="Previous page"
            title="Previous page"
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
          >
            <Icon name="arrowRight" size={18} />
          </button>
          <button
            className="rail-arrow end"
            type="button"
            aria-label="Next page"
            title="Next page"
            disabled={!canAdvance}
            onClick={() => onPage(page + 1)}
          >
            <Icon name="arrowRight" size={18} />
          </button>
        </div>
        <span className="count">Page {page}</span>
      </div>
      {state.status === "loading" ? (
        <CardSkeletonGrid count={12} />
      ) : state.status === "error" ? (
        <ErrorState message={state.message} onRetry={retry} />
      ) : state.data.length > 0 ? (
        <CardGrid items={state.data} open={open} />
      ) : (
        <div className="empty-state compact"><h2>No more titles</h2><p>There are no additional results on this page.</p></div>
      )}
      </section>
    </>
  );
}

