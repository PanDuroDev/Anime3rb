import { useCallback, useEffect, useRef, useState } from "react";
import { Select } from "../ui/Select";
import { browse, browseFilters } from "../lib/api";
import { browseFilterLabel, browseOptionLabel } from "../lib/browse-labels";
import { getSelectedProvider } from "../lib/provider-selection";
import type { BrowseFilterOptions, BrowseResult } from "../lib/api";
import { createLatestRequest, type RequestState } from "../lib/request-lifecycle";
import { CardGrid, CardSkeletonGrid } from "../components/anime/Catalog";
import { countOf } from "../lib/text";
import { ArrowPair } from "../ui/Button";
import { EmptyState, ErrorState } from "../ui/EmptyState";
import { providerDefinition } from "../lib/provider-definitions";

export default function BrowseScreen({
  page,
  genre,
  catalogType,
  open,
  onPage,
  onFilters,
  onSortChange,
  sort = null,
  ascending,
}: {
  /** Opening sort from a Home shelf's "See all" (newest or best first). */
  sort?: string | null;
  /** Persisted direction; undefined uses the provider's default. */
  ascending?: boolean | null;
  page: number;
  genre: string | null;
  catalogType: string | null;
  open: (url: string) => void;
  onPage: (page: number) => void;
  onFilters: (filters: { genre: string | null; catalogType: string | null }) => void;
  onSortChange?: (sort: string | null, ascending: boolean | null) => void;
}) {
  const requests = useRef(createLatestRequest<BrowseResult>());
  const filterRequests = useRef(createLatestRequest<BrowseFilterOptions>());
  const [localSortValue, setLocalSortValue] = useState<string | null>(sort);
  const [localAscending, setLocalAscending] = useState<boolean | null>(sort ? false : null);
  const selectedSortValue = onSortChange ? sort : localSortValue;
  const selectedAscendingValue = onSortChange ? ascending : localAscending;
  const requestAscending = selectedAscendingValue !== undefined
    ? selectedAscendingValue
    : selectedSortValue ? false : null;
  const requestKey = `${page}:${genre ?? ""}:${catalogType ?? ""}:${selectedSortValue ?? "default"}:${requestAscending === null ? "default" : requestAscending}`;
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
    () => browse(page, { genre, catalogType }, selectedSortValue, requestAscending),
    [page, genre, catalogType, selectedSortValue, requestAscending],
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

  const onFiltersRef = useRef(onFilters);
  onFiltersRef.current = onFilters;

  // Whether the selected genre / type exist for this provider: null until
  // the filter options have loaded (or when they failed to load).
  const filterOptions = filterState.status === "success" ? filterState.data : null;
  const genreAvailable = genre === null || !filterOptions
    ? null
    : filterOptions.genres.some((option) => option.value === genre);
  const typeAvailable = catalogType === null || !filterOptions
    ? null
    : filterOptions.types.some((option) => option.value === catalogType);
  const filtersRejected = genreAvailable === false || typeAvailable === false;
  // With nothing selected the catalog request never waits for the filter
  // options; a selected filter waits so an unsupported one is not requested.
  const waitForFilters = (genre !== null || catalogType !== null) && filterState.status === "loading";

  useEffect(() => {
    if (waitForFilters || filtersRejected) return;
    void requests.current.run(load, publish);
    return () => requests.current.cancel();
  }, [load, publish, waitForFilters, filtersRejected]);

  useEffect(() => {
    if (!filtersRejected) return;
    onFiltersRef.current({
      genre: genreAvailable === false ? null : genre,
      catalogType: typeAvailable === false ? null : catalogType,
    });
  }, [filtersRejected, genreAvailable, typeAvailable, genre, catalogType]);

  useEffect(() => {
    void filterRequests.current.run(loadFilterOptions, publishFilterOptions);
    return () => filterRequests.current.cancel();
  }, [loadFilterOptions, publishFilterOptions]);

  const state: RequestState<BrowseResult> = result.key === requestKey
    ? result.state
    : { status: "loading" };
  const options = filterOptions;
  const canAdvance = state.status === "success" && state.data.items.length > 0;
  const hasActiveFilters = Boolean(genre || catalogType);
  const activeOption = genre
    ? options?.genres.find((option) => option.value === genre) ?? { value: genre }
    : catalogType
      ? options?.types.find((option) => option.value === catalogType) ?? { value: catalogType }
      : null;
  const activeFilterLabel = activeOption ? browseFilterLabel(activeOption) : null;
  const selectedSort = selectedSortValue ?? (
    state.status === "success" ? state.data.selectedSort ?? "" : ""
  );
  const selectedAscending = onSortChange
    ? selectedAscendingValue !== undefined
      ? selectedAscendingValue
      : selectedSortValue ? false : state.status === "success" ? state.data.ascending : null
    : localAscending ?? (state.status === "success" ? state.data.ascending : null);

  const changeFilters = (filters: { genre: string | null; catalogType: string | null }) => {
    if (!onSortChange) {
      setLocalSortValue(null);
      setLocalAscending(null);
    }
    onFilters(filters);
  };
  const changeSort = (value: string) => {
    if (onSortChange) onSortChange(value || null, selectedAscending);
    else {
      setLocalSortValue(value || null);
      onPage(1);
    }
  };
  const changeDirection = (value: boolean) => {
    if (onSortChange) onSortChange(selectedSortValue, value);
    else {
      setLocalAscending(value);
      onPage(1);
    }
  };

  return (
    <>
      {state.status === "loading" ? (
        <p className="sr-only" role="status">Loading anime page {page}.</p>
      ) : state.status === "success" ? (
        <p className="sr-only" role="status" aria-live="polite">
          {countOf(state.data.items.length, "title")} loaded on page {page}.
        </p>
      ) : null}
      <section className="results catalog-page browse-page" aria-labelledby="browse-heading" aria-busy={state.status === "loading"}>
        <header className="catalog-page-heading">
          <h1>Browse</h1>
        </header>
        <div className="browse-filters" role="group" aria-label="Catalog filters">
          <label className="browse-filter">
            <span>Genre</span>
            <Select
              label="Genre filter"
              value={genre ?? ""}
              disabled={!options}
              options={[{ value: "", label: "All genres" }, ...(options?.genres ?? []).map((option) => ({ value: option.value, label: browseFilterLabel(option) }))]}
              onChange={(value) => changeFilters({ genre: value || null, catalogType: null })}
            />
          </label>
          <label className="browse-filter">
            <span>Type</span>
            <Select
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
                <Select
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
          <ArrowPair
            label="Browse page navigation"
            back={{ label: "Previous page", disabled: page <= 1, onClick: () => onPage(page - 1) }}
            forward={{ label: "Next page", disabled: !canAdvance, onClick: () => onPage(page + 1) }}
          />
          <span className="count">Page {page}</span>
        </div>
        {state.status === "loading" ? (
          <CardSkeletonGrid count={12} />
        ) : state.status === "error" ? (
          <ErrorState message={state.message} onRetry={retry} />
        ) : state.data.items.length > 0 ? (
          <CardGrid items={state.data.items} open={open} />
        ) : (
          <EmptyState compact title="No titles found">There are no results for the current catalog selection.</EmptyState>
        )}
      </section>
    </>
  );
}
