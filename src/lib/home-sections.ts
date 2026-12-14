/**
 * Extra Home sections built from the provider's own catalogue, so every card
 * opens a playable title. Modelled on the shelves anime apps put on their home
 * screen: a spotlight, top rated, new releases, movies, genre collections and
 * "Because you watched".
 */
import { browseOptionLabel } from "./browse-labels";
import type { BrowseFilterOptions, BrowseSelection, BrowseSortOption, Card } from "./api";

export type DiscoverPlan = {
  key: string;
  title: string;
  filters: BrowseSelection;
  sortValue: string | null;
  ascending: boolean | null;
  /** Where "See all" leads; sorted shelves have no Browse route, so none. */
  seeAll?: BrowseSelection;
};

export type DiscoverSection = DiscoverPlan & { items: Card[] };

/** Genres people browse most, in the order their shelves appear. */
export const GENRE_SHELVES = [
  "action",
  "romance",
  "comedy",
  "fantasy",
  "adventure",
  "sci-fi",
  "slice-of-life",
  "sports",
  "mystery",
  "horror",
  "drama",
  "supernatural",
] as const;
export const MAX_GENRE_SHELVES = 6;
export const SHELF_SIZE = 20;

const NO_FILTERS: BrowseSelection = { genre: null, catalogType: null };

/** The provider's sort value whose slug matches one of the hints. */
export function findSortValue(options: readonly BrowseSortOption[], hints: readonly RegExp[]): string | null {
  for (const hint of hints) {
    const match = options.find((option) => hint.test(option.value));
    if (match) return match.value;
  }
  return null;
}

/** The sections to request, given the provider's filters and sort options. */
export function discoverPlans(
  filters: BrowseFilterOptions | null,
  sortOptions: readonly BrowseSortOption[] | null | undefined,
): DiscoverPlan[] {
  sortOptions = sortOptions ?? [];
  const plans: DiscoverPlan[] = [];
  const rating = findSortValue(sortOptions, [/^rate$/, /rat(e|ing)/, /score/]);
  if (rating) {
    plans.push({ key: "top-rated", title: "Top rated", filters: NO_FILTERS, sortValue: rating, ascending: false, seeAll: { ...NO_FILTERS, sort: rating } });
  }
  const release = findSortValue(sortOptions, [/^release_date$/, /release|aired|year/]);
  if (release) {
    plans.push({ key: "new-releases", title: "New releases", filters: NO_FILTERS, sortValue: release, ascending: false, seeAll: { ...NO_FILTERS, sort: release } });
  }
  const movie = filters?.types?.find((option) => /^movies?$/.test(option.value));
  if (movie) {
    const selection = { genre: null, catalogType: movie.value };
    plans.push({ key: "movies", title: "Movies", filters: selection, sortValue: null, ascending: null, seeAll: selection });
  }
  const genres = new Set(filters?.genres?.map((option) => option.value) ?? []);
  for (const genre of GENRE_SHELVES.filter((value) => genres.has(value)).slice(0, MAX_GENRE_SHELVES)) {
    const selection = { genre, catalogType: null };
    plans.push({
      key: `genre-${genre}`,
      title: `${browseOptionLabel(genre)} anime`,
      filters: selection,
      sortValue: null,
      ascending: null,
      seeAll: selection,
    });
  }
  return plans;
}

/** The Browse genre value for an English genre label such as "Slice of Life". */
export function genreValueForLabel(filters: BrowseFilterOptions | null, label: string): string | null {
  const wanted = label.trim().toLowerCase();
  if (!wanted) return null;
  const option = filters?.genres?.find((genre) =>
    genre.value === wanted || browseOptionLabel(genre.value).toLowerCase() === wanted,
  );
  return option?.value ?? null;
}

/** Cards without duplicates or the excluded title, limited to one shelf. */
export function shelfItems(items: readonly Card[], exclude?: string): Card[] {
  const seen = new Set<string>();
  const result: Card[] = [];
  for (const item of items) {
    if (!item.url || item.url === exclude || seen.has(item.url)) continue;
    seen.add(item.url);
    result.push(item);
    if (result.length >= SHELF_SIZE) break;
  }
  return result;
}

/** One spotlight title per day, taken from the leading cards. */
export function spotlightPick(items: readonly Card[], now = new Date()): Card | null {
  const pool = items.filter((item) => item.url && item.name).slice(0, 8);
  if (!pool.length) return null;
  const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000);
  return pool[day % pool.length];
}
