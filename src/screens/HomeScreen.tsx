import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { anime as fetchAnime, browse, browseFilters, home as fetchHome, readProgress, removeProgress } from "../lib/api";
import type { BrowseFilterOptions, BrowseSelection, Card, Home, Progress } from "../lib/api";
import {
  discoverPlans,
  genreValueForLabel,
  shelfItems,
  spotlightPick,
  type DiscoverSection,
} from "../lib/home-sections";
import { usePersonalLibrary } from "../lib/use-personal-library";
import { HomeSpotlight } from "../components/HomeSpotlight";
import { createLatestRequest, type RequestState } from "../lib/request-lifecycle";
import {
  latestContinueWatchingProgress,
  progressEntriesForAnime,
} from "../lib/continue-watching";
import { animeUrlForEpisode as animeUrlFor, episodeNumber } from "../lib/episode-url";
import { ErrorState, HomeSkeleton, Rail } from "../components/Catalog";

const NO_FILTERS: BrowseSelection = { genre: null, catalogType: null };
/** Shelves load a few at a time so Home never floods the provider. */
const DISCOVER_CONCURRENCY = 3;

type BecauseYouWatched = { title: string; items: Card[]; seeAll: BrowseSelection };

export default function HomeScreen({
  open,
  resume,
  browseTo,
}: {
  open: (url: string) => void;
  resume: (url: string, play: number) => void;
  /** Opens Browse with a genre or type, for a shelf's "See all". */
  browseTo?: (selection: BrowseSelection) => void;
}) {
  const [filters, setFilters] = useState<BrowseFilterOptions | null>(null);
  const [discover, setDiscover] = useState<DiscoverSection[]>([]);
  const [because, setBecause] = useState<BecauseYouWatched | null>(null);
  const library = usePersonalLibrary();
  const requests = useRef(createLatestRequest<Home>());
  const [state, setState] = useState<RequestState<Home>>({ status: "loading" });
  const [history, setHistory] = useState<Progress[]>(() => readProgress());
  const seen = useMemo(() => new Map(history.map((item) => [item.url, item])), [history]);
  const removeFromHistory = (item: Card) => {
    // A grouped anime card represents every saved episode for that anime.
    // Remove all of them together so an older episode cannot reappear as a fallback.
    const removed = progressEntriesForAnime(history, item.url);
    const urlsToRemove = new Set(removed.map((entry) => entry.url));
    if (!urlsToRemove.size) urlsToRemove.add(item.url);
    urlsToRemove.forEach(removeProgress);
    setHistory((current) => current.filter((entry) => !urlsToRemove.has(entry.url)));
  };
  const watching = useMemo<Card[]>(
    () =>
      latestContinueWatchingProgress(history).map((item) => ({
        name: item.anime,
        url: item.url,
        image: item.image,
        episode: episodeNumber(item.url),
        providerId: item.providerId,
        mediaId: item.mediaId,
        canonicalWorkId: item.canonicalWorkId,
        playbackItemId: item.playbackItemId,
      })),
    [history]
  );
  const load = useCallback(() => fetchHome(), []);
  const publish = useCallback((next: RequestState<Home>) => setState(next), []);
  const retry = useCallback(() => {
    void requests.current.run(load, publish);
  }, [load, publish]);

  useEffect(() => {
    void requests.current.run(load, publish);
    return () => requests.current.cancel();
  }, [load, publish]);

  // Discovery shelves: the provider's own catalogue sorted and filtered, so
  // every card is playable. Each shelf appears as soon as it loads; one that
  // fails is simply left out.
  useEffect(() => {
    let live = true;
    void (async () => {
      const [filterResult, firstPage] = await Promise.allSettled([browseFilters(), browse(1, NO_FILTERS)]);
      const options = filterResult.status === "fulfilled" ? filterResult.value ?? null : null;
      if (!live) return;
      setFilters(options);
      const plans = discoverPlans(options, firstPage.status === "fulfilled" ? firstPage.value?.sortOptions ?? [] : []);
      const loaded: Array<DiscoverSection | null> = plans.map(() => null);
      let next = 0;
      const worker = async () => {
        while (live && next < plans.length) {
          const index = next++;
          const plan = plans[index];
          try {
            const result = await browse(1, plan.filters, plan.sortValue, plan.ascending);
            const items = shelfItems(result?.items ?? []);
            loaded[index] = items.length ? { ...plan, items } : null;
          } catch {
            loaded[index] = null;
          }
          if (live) setDiscover(loaded.filter((section): section is DiscoverSection => section !== null));
        }
      };
      await Promise.all(Array.from({ length: DISCOVER_CONCURRENCY }, worker));
    })();
    return () => { live = false; };
  }, []);

  // "Because you watched": more from the main genre of the latest title.
  const lastWatched = watching[0];
  const lastWatchedAnimeUrl = lastWatched && (!lastWatched.providerId || lastWatched.providerId === "anime3rb")
    ? animeUrlFor(lastWatched.url)
    : null;
  useEffect(() => {
    setBecause(null);
    if (!lastWatchedAnimeUrl || !filters) return;
    let live = true;
    void (async () => {
      try {
        const details = await fetchAnime(lastWatchedAnimeUrl);
        const genre = (details?.genres ?? []).map((label) => genreValueForLabel(filters, label)).find(Boolean);
        if (!genre) return;
        const result = await browse(1, { genre, catalogType: null });
        const items = shelfItems(result?.items ?? [], details.url || lastWatchedAnimeUrl);
        if (live && items.length) {
          setBecause({
            title: `Because you watched ${details.name || lastWatched?.name || "this"}`,
            items,
            seeAll: { genre, catalogType: null },
          });
        }
      } catch {
        // Optional personalisation; Home works without it.
      }
    })();
    return () => { live = false; };
  }, [lastWatchedAnimeUrl, filters, lastWatched?.name]);

  const libraryShelf = (list: "watchlist" | "favorites"): Card[] =>
    library.entries
      .filter((entry) => entry.lists.includes(list))
      .sort((left, right) => right.updatedAt - left.updatedAt)
      .slice(0, 20)
      .map((entry) => ({
        name: entry.name,
        url: entry.url,
        image: entry.image,
        providerId: entry.providerId,
        mediaId: entry.mediaId,
        canonicalWorkId: entry.canonicalWorkId,
      }));
  const watchlist = libraryShelf("watchlist");
  const favorites = libraryShelf("favorites");

  const section = (key: string) => discover.find((entry) => entry.key === key);
  const recentlyAdded = state.status === "success"
    ? state.data.rails.find((rail) => rail.title === "Recently added")?.items ?? []
    : [];
  const spotlight = spotlightPick(section("top-rated")?.items ?? recentlyAdded);
  const shelf = (entry: DiscoverSection | undefined) => entry && (
    <Rail
      key={entry.key}
      title={entry.title}
      items={entry.items}
      open={(item) => open(item.url)}
      onSeeAll={entry.seeAll && browseTo ? () => browseTo(entry.seeAll as BrowseSelection) : undefined}
    />
  );
  const remoteRail = (title: string) => {
    if (state.status !== "success") return null;
    const rail = state.data.rails.find((entry) => entry.title === title);
    return rail ? <Rail key={rail.title} title={rail.title} items={rail.items} open={(item) => open(item.url)} /> : null;
  };
  const otherRemoteRails = state.status === "success"
    ? state.data.rails.filter((rail) => rail.title !== "Latest episodes" && rail.title !== "Recently added")
    : [];

  return (
    <div className="home-page">
      <header className="catalog-page-heading">
        <h1>Home</h1>
      </header>
      {spotlight && <HomeSpotlight item={spotlight} onOpen={(item) => open(item.url)} />}
      {/* Local Continue watching stays independent from remote catalog request state. */}
      {watching.length > 0 && (
        <Rail
          title="Continue watching"
          items={watching}
          progress={seen}
          open={(item) => {
            if (!item.providerId || item.providerId === "anime3rb") {
              resume(animeUrlFor(item.url), episodeNumber(item.url));
              return;
            }
            // CNo and TopCinema episode URLs carry no Anime3rb-style episode
            // number, so their card opens the title, where the next episode
            // is marked.
            const mediaUrl = seen.get(item.url)?.mediaUrl;
            open(mediaUrl || item.url);
          }}
          onRemove={removeFromHistory}
        />
      )}
      {state.status === "error" ? (
        <ErrorState message={state.message} onRetry={retry} />
      ) : state.status === "loading" ? (
        <HomeSkeleton />
      ) : (
        <>
          {state.data.warnings?.length ? (
            <div className="home-warning" role="status">
              <strong>Some catalog pages could not be loaded.</strong>
              <span>Showing available results. {state.data.warnings.join(" ")}</span>
            </div>
          ) : null}
          {remoteRail("Latest episodes")}
          {watchlist.length > 0 && (
            <Rail title="Your Watchlist" items={watchlist} open={(item) => open(item.url)} />
          )}
          {because && (
            <Rail
              title={because.title}
              items={because.items}
              open={(item) => open(item.url)}
              onSeeAll={browseTo ? () => browseTo(because.seeAll) : undefined}
            />
          )}
          {shelf(section("top-rated"))}
          {shelf(section("new-releases"))}
          {remoteRail("Recently added")}
          {otherRemoteRails.map((rail) => (
            <Rail key={rail.title} title={rail.title} items={rail.items} open={(item) => open(item.url)} />
          ))}
          {shelf(section("movies"))}
          {discover.filter((entry) => entry.key.startsWith("genre-")).map((entry) => shelf(entry))}
          {favorites.length > 0 && (
            <Rail title="Your Favorites" items={favorites} open={(item) => open(item.url)} />
          )}
        </>
      )}
    </div>
  );
}
