import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { browse } from "../lib/api";
import type { BrowseResult } from "../lib/api";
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
  const requests = useRef(createLatestRequest<BrowseResult>());
  const [sortValue, setSortValue] = useState<string | null>(null);
  const [ascending, setAscending] = useState<boolean | null>(null);
  const [result, setResult] = useState<{
    key: string;
    state: RequestState<BrowseResult>;
  }>({
    key: `${page}:default:default`,
    state: { status: "loading" },
  });

  const requestKey = `${page}:${sortValue ?? "default"}:${ascending === null ? "default" : ascending}`;
  const load = useCallback(
    () => browse(page, sortValue, ascending),
    [page, sortValue, ascending],
  );
  const publish = useCallback((state: RequestState<BrowseResult>) => {
    setResult({ key: requestKey, state });
  }, [requestKey]);
  const retry = useCallback(() => {
    void requests.current.run(load, publish);
  }, [load, publish]);

  useEffect(() => {
    void requests.current.run(load, publish);
    return () => requests.current.cancel();
  }, [load, publish]);

  const state: RequestState<BrowseResult> = result.key === requestKey
    ? result.state
    : { status: "loading" };
  const canAdvance = state.status === "success" && state.data.items.length > 0;
  const selectedSort = sortValue ?? (
    state.status === "success" ? state.data.selectedSort ?? "" : ""
  );
  const selectedAscending = ascending ?? (
    state.status === "success" ? state.data.ascending : null
  );

  const changeSort = (value: string) => {
    setSortValue(value);
    onPage(1);
  };
  const changeDirection = (value: boolean) => {
    setAscending(value);
    onPage(1);
  };

  return (
    <>
      {state.status === "loading" ? (
        <p className="sr-only" role="status">Loading anime page {page}.</p>
      ) : state.status === "success" ? (
        <p className="sr-only" role="status" aria-live="polite">
          {state.data.items.length} {state.data.items.length === 1 ? "title" : "titles"} loaded on page {page}.
        </p>
      ) : null}
      <section className="results" aria-labelledby="browse-heading" aria-busy={state.status === "loading"}>
        <div className="section-head browse-head">
          <h1 id="browse-heading">All anime</h1>
          <div className="browse-sort-controls" role="group" aria-label="Browse sorting">
            {state.status === "success" && state.data.sortOptions.length > 0 && (
              <label className="browse-sort-select">
                <span>Sort by</span>
                <select
                  aria-label="Sort by"
                  value={selectedSort}
                  onChange={(event) => changeSort(event.target.value)}
                >
                  {state.data.sortOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
            )}
            {selectedAscending !== null && (
              <label className="browse-sort-direction">
                <input
                  type="checkbox"
                  aria-label="Sort ascending"
                  checked={selectedAscending}
                  onChange={(event) => changeDirection(event.target.checked)}
                />
                <span>Ascending</span>
              </label>
            )}
          </div>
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
        ) : state.data.items.length > 0 ? (
          <CardGrid items={state.data.items} open={open} />
        ) : (
          <div className="empty-state compact"><h2>No more titles</h2><p>There are no additional results on this page.</p></div>
        )}
      </section>
    </>
  );
}
