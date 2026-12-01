import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { browse, browseFilters } from "../lib/api";
import type { BrowseFilterOptions, Card } from "../lib/api";
import { createLatestRequest, type RequestState } from "../lib/request-lifecycle";
import { CardGrid, CardSkeletonGrid, ErrorState } from "../components/Catalog";

export default function BrowseScreen({
  page,
  genre,
  catalogType,
  open,
  onPage,
  onFilters,
}: {
  page: number;
  genre: string | null;
  catalogType: string | null;
  open: (url: string) => void;
  onPage: (page: number) => void;
  onFilters: (filters: { genre: string | null; catalogType: string | null }) => void;
}) {
  const requests = useRef(createLatestRequest<Card[]>());
  const filterRequests = useRef(createLatestRequest<BrowseFilterOptions>());
  const requestKey = page + ":" + (genre ?? "") + ":" + (catalogType ?? "");
  const [result, setResult] = useState<{ key: string; state: RequestState<Card[]> }>({
    key: requestKey,
    state: { status: "loading" },
  });
  const [filterState, setFilterState] = useState<RequestState<BrowseFilterOptions>>({
    status: "loading",
  });

  const load = useCallback(() => browse(page, { genre, catalogType }), [page, genre, catalogType]);
  const publish = useCallback((state: RequestState<Card[]>) => {
    setResult({ key: requestKey, state });
  }, [requestKey]);
  const retry = useCallback(() => {
    void requests.current.run(load, publish);
  }, [load, publish]);

  const loadFilterOptions = useCallback(() => browseFilters(), []);
  const publishFilterOptions = useCallback((state: RequestState<BrowseFilterOptions>) => {
    setFilterState(state);
  }, []);
  const retryFilterOptions = useCallback(() => {
    void filterRequests.current.run(loadFilterOptions, publishFilterOptions);
  }, [loadFilterOptions, publishFilterOptions]);

  useEffect(() => {
    void requests.current.run(load, publish);
    return () => requests.current.cancel();
  }, [load, publish]);

  useEffect(() => {
    void filterRequests.current.run(loadFilterOptions, publishFilterOptions);
    return () => filterRequests.current.cancel();
  }, [loadFilterOptions, publishFilterOptions]);

  const state: RequestState<Card[]> = result.key === requestKey
    ? result.state
    : { status: "loading" };
  const options = filterState.status === "success" ? filterState.data : null;
  const canAdvance = state.status === "success" && state.data.length > 0;
  const hasActiveFilters = Boolean(genre || catalogType);
  const activeFilterLabel = genre
    ? options?.genres.find((option) => option.value === genre)?.label
    : catalogType
      ? options?.types.find((option) => option.value === catalogType)?.label
      : null;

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
        <div className="browse-filters" role="group" aria-label="Catalog filters">
          <label className="browse-filter">
            <span>Genre</span>
            <select
              aria-label="Genre filter"
              value={genre ?? ""}
              disabled={!options}
              onChange={(event) => onFilters({
                genre: event.currentTarget.value || null,
                catalogType: null,
              })}
            >
              <option value="">All genres</option>
              {options?.genres.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className="browse-filter">
            <span>Type</span>
            <select
              aria-label="Type filter"
              value={catalogType ?? ""}
              disabled={!options}
              onChange={(event) => onFilters({
                genre: null,
                catalogType: event.currentTarget.value || null,
              })}
            >
              <option value="">All types</option>
              {options?.types.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <button
            className="ghost"
            type="button"
            disabled={!hasActiveFilters}
            onClick={() => onFilters({ genre: null, catalogType: null })}
          >
            Reset filters
          </button>
          {filterState.status === "loading" ? (
            <p className="browse-filter-note" role="status">Loading available catalog filters…</p>
          ) : filterState.status === "error" ? (
            <div className="browse-filter-error" role="alert">
              <span>Available filters could not be loaded: {filterState.message}</span>
              <button className="ghost" type="button" onClick={retryFilterOptions}>Retry filters</button>
            </div>
          ) : null}
        </div>

        <div className="section-head browse-head">
          <h1 id="browse-heading">{activeFilterLabel ?? "All anime"}</h1>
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
          <div className="empty-state compact">
            <h2>No titles found</h2>
            <p>There are no results for the current catalog selection.</p>
          </div>
        )}
      </section>
    </>
  );
}
