import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import BrowseSelect from "../components/BrowseSelect";
import { browse, browseFilters } from "../lib/api";
import { browseFilterLabel, browseOptionLabel } from "../lib/browse-labels";
import { getSelectedProvider } from "../lib/provider-selection";
import type { BrowseFilterOptions, BrowseResult } from "../lib/api";
import { createLatestRequest, type RequestState } from "../lib/request-lifecycle";
import { CardGrid, CardSkeletonGrid, ErrorState } from "../components/Catalog";
import { providerDefinition } from "../lib/provider-definitions";

export default function BrowseScreen({
  page,
  genre,
  catalogType,
  open,
  onPage,
  onFilters,
  sort = null,
}: {
  /** Opening sort from a Home shelf's "See all" (newest or best first). */
  sort?: string | null;
  page: number;
  genre: string | null;
  catalogType: string | null;
  open: (url: string) => void;
  onPage: (page: number) => void;
  onFilters: (filters: { genre: string | null; catalogType: string | null }) => void;
}) {
  const requests = useRef(createLatestRequest<BrowseResult>());
  const filterRequests = useRef(createLatestRequest<BrowseFilterOptions>());
  const [sortValue, setSortValue] = useState<string | null>(sort);
  const [ascending, setAscending] = useState<boolean | null>(sort ? false : null);
  const requestKey = `${page}:${genre ?? ""}:${catalogType ?? ""}:${sortValue ?? "default"}:${ascending === null ? "default" : ascending}`;
  const [result, setResult] = useState<{
    key: string;
    state: RequestState<BrowseResult>;
  }>({
    key: requestKey,
    state: { status: "loading" },
  });
  const [filterState, setFilterState] = useState<RequestState<BrowseFilterOptions>>({
    status: "loading",
  });

  const load = useCallback(
    () => browse(page, { genre, catalogType }, sortValue, ascending),
    [page, genre, catalogType, sortValue, ascending],
  );
  const publish = useCallback((state: RequestState<BrowseResult>) => {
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

  const state: RequestState<BrowseResult> = result.key === requestKey
    ? result.state
    : { status: "loading" };
  const options = filterState.status === "success" ? filterState.data : null;
  const canAdvance = state.status === "success" && state.data.items.length > 0;
  const hasActiveFilters = Boolean(genre || catalogType);
  const activeOption = genre
    ? options?.genres.find((option) => option.value === genre) ?? { value: genre }
    : catalogType
      ? options?.types.find((option) => option.value === catalogType) ?? { value: catalogType }
      : null;
  const activeFilterLabel = activeOption ? browseFilterLabel(activeOption) : null;
  const selectedSort = sortValue ?? (
    state.status === "success" ? state.data.selectedSort ?? "" : ""
  );
  const selectedAscending = ascending ?? (
    state.status === "success" ? state.data.ascending : null
  );

  const changeFilters = (filters: { genre: string | null; catalogType: string | null }) => {
    setSortValue(null);
    setAscending(null);
    onFilters(filters);
  };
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
      <section className="results catalog-page browse-page" aria-labelledby="browse-heading" aria-busy={state.status === "loading"}>
        <header className="catalog-page-heading">
          <h1>Browse</h1>
        </header>
        <div className="browse-filters" role="group" aria-label="Catalog filters">
          <label className="browse-filter">
            <span>Genre</span>
            <BrowseSelect
              label="Genre filter"
              value={genre ?? ""}
              disabled={!options}
              options={[{ value: "", label: "All genres" }, ...(options?.genres ?? []).map((option) => ({ value: option.value, label: browseFilterLabel(option) }))]}
              onChange={(value) => changeFilters({ genre: value || null, catalogType: null })}
            />
          </label>
          <label className="browse-filter">
            <span>Type</span>
            <BrowseSelect
              label="Type filter"
              value={catalogType ?? ""}
              disabled={!options}
              options={[{ value: "", label: "All types" }, ...(options?.types ?? []).map((option) => ({ value: option.value, label: browseFilterLabel(option) }))]}
              onChange={(value) => changeFilters({ genre: null, catalogType: value || null })}
            />
          </label>
          {/* Shown only once a filter is set; disabled it took a row on phones. */}
          {hasActiveFilters && (
            <button
              className="ghost"
              type="button"
              onClick={() => changeFilters({ genre: null, catalogType: null })}
            >
              Reset filters
            </button>
          )}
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
          <h2 id="browse-heading">{activeFilterLabel ?? (providerDefinition(getSelectedProvider())?.anime !== false ? "All anime" : "All titles")}</h2>
          <div className="browse-sort-controls" role="group" aria-label="Browse sorting">
            {state.status === "success" && state.data.sortOptions.length > 0 && (
              <label className="browse-sort-select">
                <span>Sort by</span>
                <BrowseSelect
                  label="Sort by"
                  value={selectedSort}
                  options={state.data.sortOptions.map((option) => ({ value: option.value, label: browseOptionLabel(option.value) }))}
                  onChange={changeSort}
                />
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
              <Icon name="chevron-right" size={18} />
            </button>
            <button
              className="rail-arrow end"
              type="button"
              aria-label="Next page"
              title="Next page"
              disabled={!canAdvance}
              onClick={() => onPage(page + 1)}
            >
              <Icon name="chevron-right" size={18} />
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
          <div className="empty-state compact">
            <h2>No titles found</h2>
            <p>There are no results for the current catalog selection.</p>
          </div>
        )}
      </section>
    </>
  );
}
