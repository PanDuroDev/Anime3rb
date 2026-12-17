import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { anime as fetchAnime, browse, browseFilters, home as fetchHome, keptAnswers, readProgress, removeProgress } from "../lib/api";
import type { BrowseFilterOptions, BrowseResult, BrowseSelection, Card, Home, Progress } from "../lib/api";
import {
  discoverPlans,
  genreValueForLabel,
  shelfItems,
  spotlightPick,
  type DiscoverPlan,
  type DiscoverSection,
} from "../lib/home-sections";
import { usePersonalLibrary } from "../lib/use-personal-library";
import { HomeSpotlight } from "../components/anime/HomeSpotlight";
import { createLatestRequest, type RequestState } from "../lib/request-lifecycle";
import {
  latestContinueWatchingProgress,
  progressEntriesForAnime,
} from "../lib/continue-watching";
import { animeUrlForEpisode as animeUrlFor, episodeNumber } from "../lib/episode-url";
import { HomeSkeleton, Rail } from "../components/anime/Catalog";
import { ErrorState } from "../ui/EmptyState";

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
  // The spotlight waits for the top-rated titles, so it never changes its mind on screen.
  const [spotlightReady, setSpotlightReady] = useState(false);
  const spotlightItems = useRef<Card[] | null>(null);
  const [because, setBecause] = useState<BecauseYouWatched | null>(null);
  const library = usePersonalLibrary();
  const requests = useRef(createLatestRequest<Home>());
  const [state, setState] = useState<RequestState<Home>>({ status: "loading" });
  // Last time's Home stands in until the provider answers, and stays if it doesn't.
  const [kept, setKept] = useState<Home | null>(null);
  const [history, setHistory] = useState<Progress[]>(() => readProgress());
  const seen = useMemo(() => new Map(history.map((item) => [item.url, item])), [history]);
  const removeFromHistory = (item: Card) => {
    // A grouped anime card represents every saved episode for that anime.
    // Remove all of them together so an older episode cannot reappear as a fallback.
    const removed = progressEntriesForAnime(history, item.url);
    const urlsToRemove = new Set(removed.map((entry) => entry.url));
    if (!urlsToRemove.size) urlsToRemove.add(item.url);
    removeProgress([...urlsToRemove]);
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
  const load = useCallback(async () => {
    const [last] = await keptAnswers([{ kind: "home" }]);
    setKept(last as Home | null);
    return fetchHome();
  }, []);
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
    // Last time's shelf stays until the new one arrives, or for good if that fails.
    const shelves = new Map<string, DiscoverSection>();
    const add = (plan: DiscoverPlan, result: BrowseResult | null) => {
      const items = shelfItems(result?.items ?? []);
      if (items.length) shelves.set(plan.key, { ...plan, items });
      if (plan.key !== "top-rated") return;
      // Chosen once, so a refresh never swaps the title being looked at.
      if (items.length) spotlightItems.current ??= items;
      setSpotlightReady(true);
    };
    const show = (plans: readonly DiscoverPlan[]) =>
      setDiscover(plans.flatMap((plan) => shelves.get(plan.key) ?? []));
    void (async () => {
      const [lastFilters, lastPage] = await keptAnswers([{ kind: "browseFilters" }, { kind: "browse", filters: NO_FILTERS }]);
      if (!live) return;
      if (lastFilters && lastPage) {
        const plans = discoverPlans(lastFilters as BrowseFilterOptions, (lastPage as BrowseResult).sortOptions);
        const answers = await keptAnswers(plans.map(({ filters, sortValue, ascending }) => ({ kind: "browse", filters, sortValue, ascending })));
        if (!live) return;
        setFilters(lastFilters as BrowseFilterOptions);
        plans.forEach((plan, index) => { if (answers[index]) add(plan, answers[index] as BrowseResult); });
        show(plans);
        if (plans[0]?.key !== "top-rated") setSpotlightReady(true);
      }
      const [filterResult, firstPage] = await Promise.allSettled([browseFilters(), browse(1, NO_FILTERS)]);
      // Without an answer, last time's genres still name the shelves.
      const options = (filterResult.status === "fulfilled" ? filterResult.value : lastFilters as BrowseFilterOptions) ?? null;
      const page = firstPage.status === "fulfilled" ? firstPage.value : lastPage as BrowseResult | null;
      if (!live) return;
      // The same genres again would only build "Because you watched" a second time.
      setFilters((current) => (JSON.stringify(current) === JSON.stringify(options) ? current : options));
      const plans = discoverPlans(options, page?.sortOptions);
      if (plans[0]?.key !== "top-rated") setSpotlightReady(true);
      let next = 0;
      const worker = async () => {
        while (live && next < plans.length) {
          const plan = plans[next++];
          let result: BrowseResult | null = null;
          try {
            result = await browse(1, plan.filters, plan.sortValue, plan.ascending);
          } catch {
            // Left out, or last time's shelf stays.
          }
          if (!live) return;
          add(plan, result);
          show(plans);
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
  const shown = state.status === "success" ? state.data : kept;
  const recentlyAdded = shown?.rails.find((rail) => rail.title === "Recently added")?.items ?? [];
  if (spotlightReady && recentlyAdded.length) spotlightItems.current ??= recentlyAdded;
  const spotlight = spotlightReady ? spotlightPick(spotlightItems.current ?? []) : null;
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
    const rail = shown?.rails.find((entry) => entry.title === title);
    return rail ? <Rail key={rail.title} title={rail.title} items={rail.items} open={(item) => open(item.url)} /> : null;
  };
  const otherRemoteRails = shown?.rails.filter(
    (rail) => rail.title !== "Latest episodes" && rail.title !== "Recently added",
  ) ?? [];

  return (
    <div className="home-page">
      <header className="catalog-page-heading">
        <h1>Home</h1>
      </header>
      {spotlight
        ? <HomeSpotlight item={spotlight} onOpen={(item) => open(item.url)} />
        : !spotlightReady && state.status !== "error" && <div className="home-spotlight is-loading" aria-hidden="true" />}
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
            // Other providers' episode URLs carry no Anime3rb-style episode
            // number, so their card opens the title, where the next episode
            // is marked.
            const mediaUrl = seen.get(item.url)?.mediaUrl;
            open(mediaUrl || item.url);
          }}
          onRemove={removeFromHistory}
        />
      )}
      {state.status === "loading" && !shown ? <HomeSkeleton /> : (
        <>
          {/* What's new first, then the person's own shelves, then the catalogue from fresh to broad.
              Their own shelves don't need the provider, so they stay when it fails. */}
          {state.status === "error" && !shown && <ErrorState message={state.message} onRetry={retry} />}
          {state.status === "error" && shown && (
            <div className="home-warning" role="status">
              <strong>Home could not be refreshed.</strong>
              <span>This is what it showed last time.</span>
              <button className="ghost" type="button" onClick={retry}>Try again</button>
            </div>
          )}
          {shown?.warnings?.length ? (
            <div className="home-warning" role="status">
              <strong>Some catalog pages could not be loaded.</strong>
              <span>Showing available results. {shown.warnings.join(" ")}</span>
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
          {shown && shelf(section("new-releases"))}
          {shown && shelf(section("top-rated"))}
          {favorites.length > 0 && (
            <Rail title="Your Favorites" items={favorites} open={(item) => open(item.url)} />
          )}
          {shown && (
            <>
              {remoteRail("Recently added")}
              {otherRemoteRails.map((rail) => (
                <Rail key={rail.title} title={rail.title} items={rail.items} open={(item) => open(item.url)} />
              ))}
              {shelf(section("movies"))}
              {/* "Because you watched" already shows its genre. */}
              {discover
                .filter((entry) => entry.key.startsWith("genre-") && entry.key !== `genre-${because?.seeAll.genre}`)
                .map((entry) => shelf(entry))}
            </>
          )}
        </>
      )}
    </div>
  );
}
