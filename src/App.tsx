import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { exit, onBackButtonPress } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import Player from "./components/Player";
import EpisodeCard, { episodeTitle } from "./components/EpisodeCard";
import UpdateBanner from "./components/UpdateBanner";
import { Icon } from "./components/Icon";
import { Img } from "./components/Img";
import {
  Anime,
  Card,
  fillerClassifications as fetchFillerClassifications,
  Home,
  Progress,
  anime as fetchAnime,
  browse,
  home as fetchHome,
  readProgress,
  removeProgress,
  search as searchTitles,
} from "./lib/api";
import { createLatestRequest, type RequestState } from "./lib/request-lifecycle";
import {
  backNavigation,
  canGoBack,
  createNavigationHistory,
  currentNavigation,
  pushNavigation,
  replaceNavigation,
  type NavigationHistory,
} from "./lib/navigation-history";
import {
  canonicalAnimeUrlFromEpisode,
  latestContinueWatchingProgress,
  progressEntriesForAnime,
} from "./lib/continue-watching";

type View =
  | { kind: "home" }
  | { kind: "search"; query: string; draft: string }
  | { kind: "browse"; page: number }
  | { kind: "anime"; url: string; episodeQuery: string; episodePage: number }
  | { kind: "watch"; url: string; number: number };

const animeUrlFor = (episodeUrl: string) =>
  canonicalAnimeUrlFromEpisode(episodeUrl) ??
  episodeUrl.replace("/episode/", "/titles/").replace(/\/[^/]+$/, "");
const episodeNumber = (url: string) => Number(url.split("/").pop() || 0);
const normalizeEpisodeNumberQuery = (query: string) =>
  query
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .trim();

const EPISODES_PER_PAGE = 25;
const WATCH_SIDEBAR_PAGE_SIZE = 24;

export default function App() {
  const [navigation, setNavigation] = useState<NavigationHistory<View>>(() =>
    createNavigationHistory<View>({ kind: "home" }),
  );
  const navigationRef = useRef(navigation);
  const exitRequested = useRef(false);
  const [query, setQuery] = useState("");
  const view = currentNavigation(navigation);

  const commitNavigation = useCallback((next: NavigationHistory<View>) => {
    if (next === navigationRef.current) return;
    navigationRef.current = next;
    setNavigation(next);
  }, []);

  const go = useCallback((
    next: View,
    operation: "push" | "replace" = "push",
  ) => {
    const current = navigationRef.current;
    const updated = operation === "replace"
      ? replaceNavigation(current, next)
      : pushNavigation(current, next);
    if (updated === current) return;

    commitNavigation(updated);
    if (operation === "push") window.scrollTo({ top: 0 });
  }, [commitNavigation]);

  const back = useCallback((): boolean => {
    const current = navigationRef.current;
    if (!canGoBack(current)) return false;

    commitNavigation(backNavigation(current));
    exitRequested.current = false;
    window.scrollTo({ top: 0 });
    return true;
  }, [commitNavigation]);

  // The Android handler takes over the platform default, so route Back through
  // the same in-app history and exit only when the app-owned stack is at root.
  useEffect(() => {
    if (!isTauri() || !/Android/i.test(navigator.userAgent)) return;

    let disposed = false;
    let listener: Awaited<ReturnType<typeof onBackButtonPress>> | null = null;

    const register = async () => {
      try {
        const registered = await onBackButtonPress(() => {
          if (back()) return;
          if (exitRequested.current) return;

          exitRequested.current = true;
          void exit(0).catch((error: unknown) => {
            exitRequested.current = false;
            console.error("Unable to exit after root Android Back.", error);
          });
        });

        if (disposed) {
          void registered.unregister().catch((error: unknown) => {
            console.error("Unable to unregister the Android Back listener.", error);
          });
          return;
        }
        listener = registered;
      } catch (error) {
        console.error("Unable to register the Android Back listener.", error);
      }
    };

    void register();

    return () => {
      disposed = true;
      if (listener) {
        void listener.unregister().catch((error: unknown) => {
          console.error("Unable to unregister the Android Back listener.", error);
        });
      }
    };
  }, [back]);

  const updateSearchInput = (value: string) => {
    setQuery(value);
    if (view.kind === "search") {
      go({ ...view, draft: value }, "replace");
    }
  };

  // Home rails mix episodes and titles: an episode card goes straight to the watch page.
  const openCard = (url: string) => {
    if (url.includes("/episode/")) {
      go({ kind: "watch", url: animeUrlFor(url), number: episodeNumber(url) });
    } else {
      go({ kind: "anime", url, episodeQuery: "", episodePage: 1 });
    }
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const text = (view.kind === "search" ? view.draft : query).trim();
    if (!text) return;

    setQuery(text);
    go(
      { kind: "search", query: text, draft: text },
      view.kind === "search" ? "replace" : "push",
    );
  };

  const searchInputValue = view.kind === "search" ? view.draft : query;

  return (
    <div className="app">
      <header className={`topbar${view.kind === "watch" ? " is-watch" : ""}`}>
        <button className="brand" type="button" onClick={() => go({ kind: "home" })}>
          <span className="brand-dot"><Icon name="play" size={15} /></span> Anime<b>3rb</b>
        </button>
        {view.kind !== "watch" && (
          <form className="searchbox" onSubmit={submit}>
            <input
              value={searchInputValue}
              onChange={(event) => updateSearchInput(event.target.value)}
              placeholder="Search anime…"
              aria-label="Search"
            />
            <button type="submit" aria-label="Search">
              <Icon name="arrowRight" size={18} />
            </button>
          </form>
        )}
        <nav className="topnav">
          <button
            className={`nav-link${view.kind === "home" ? " is-active" : ""}`}
            aria-current={view.kind === "home" ? "page" : undefined}
            type="button"
            onClick={() => go({ kind: "home" })}
          >
            Home
          </button>
          <button
            className={`nav-link${view.kind === "browse" ? " is-active" : ""}`}
            aria-current={view.kind === "browse" ? "page" : undefined}
            type="button"
            onClick={() => go(
              { kind: "browse", page: 1 },
              view.kind === "browse" ? "replace" : "push",
            )}
          >
            Browse
          </button>
        </nav>
      </header>

      <main>
        {view.kind === "home" && (
          <HomeView open={openCard} resume={(url, play) => go({ kind: "watch", url, number: play })} />
        )}
        {view.kind === "search" && <SearchView query={view.query} open={openCard} />}
        {view.kind === "browse" && (
          <BrowseView
            page={view.page}
            open={openCard}
            onPage={(page) => go({ kind: "browse", page }, "replace")}
          />
        )}
        {view.kind === "anime" && (
          <AnimeView
            url={view.url}
            episodeQuery={view.episodeQuery}
            episodePage={view.episodePage}
            onEpisodeQueryChange={(episodeQuery) => go(
              { ...view, episodeQuery, episodePage: 1 },
              "replace",
            )}
            onEpisodePageChange={(episodePage) => go(
              { ...view, episodePage },
              "replace",
            )}
            play={(number) => go({ kind: "watch", url: view.url, number })}
          />
        )}
        {view.kind === "watch" && (
          <WatchView
            url={view.url}
            number={view.number}
            open={(number) => go({ kind: "watch", url: view.url, number }, "replace")}
            back={back}
          />
        )}
      </main>
      <UpdateBanner />
    </div>
  );
}

function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="empty-state state-error" role="alert">
      <h2>Unable to load this content</h2>
      <p>{message}</p>
      {onRetry && (
        <button className="retry-button" type="button" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

function AnimeSkeleton() {
  return (
    <div className="anime-page" role="status" aria-label="Loading anime details">
      <section className="anime-head">
        <span className="skeleton-detail-poster" />
        <div className="anime-info">
          <span className="skeleton-heading wide" />
          <span className="skeleton-meta" />
          <span className="skeleton-copy" />
          <span className="skeleton-action" />
        </div>
      </section>
      <section className="episodes">
        <div className="section-head"><span className="skeleton-heading" /></div>
        <div className="ep-grid">
          {Array.from({ length: 8 }, (_, index) => <div className="episode-grid-skeleton" key={index} />)}
        </div>
      </section>
    </div>
  );
}

function WatchSkeleton() {
  return (
    <div className="watch-page" role="status" aria-label="Loading episode">
      <div className="watch-bar"><span className="skeleton-line watch-back-skeleton" /><span className="skeleton-heading" /></div>
      <div className="watch-layout">
        <div className="watch-player-skeleton" />
        <aside className="watch-side">
          <div className="section-head"><span className="skeleton-heading" /></div>
          <div className="side-list">
            {Array.from({ length: 7 }, (_, index) => <div className="episode-skeleton" key={index}><i /><span /></div>)}
          </div>
        </aside>
      </div>
    </div>
  );
}

function SkeletonCard() {
  return (
    <div className="card-skeleton" aria-hidden="true">
      <span className="skeleton-poster" />
      <span className="skeleton-line" />
    </div>
  );
}

function CardSkeletonGrid({ count }: { count: number }) {
  return (
    <div className="grid skeleton-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => <SkeletonCard key={index} />)}
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div className="home-skeleton" role="status" aria-label="Loading home page">
      {[0, 1, 2].map((row) => (
        <section className="rail" key={row} aria-hidden="true">
          <div className="section-head"><span className="skeleton-heading" /></div>
          <div className="skeleton-row">{Array.from({ length: 7 }, (_, index) => <SkeletonCard key={index} />)}</div>
        </section>
      ))}
    </div>
  );
}

function CardGrid({ items, open }: { items: Card[]; open: (url: string) => void }) {
  return (
    <div className="grid">
      {items.map((item) => (
        <button className="card" key={item.url} type="button" onClick={() => open(item.url)}>
          <span className="poster">
            <Img src={item.image} />
            <span className="poster-caption">
              {item.episode ? <span className="badge">EP {item.episode}</span> : null}
              <span className="card-name" title={item.name}>
                {item.name}
              </span>
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** Horizontal shelf with arrow buttons and a hidden scrollbar. */
function Rail({
  title,
  items,
  open,
  progress,
  onRemove,
}: {
  title: string;
  items: Card[];
  open: (item: Card) => void;
  progress?: Map<string, Progress>;
  onRemove?: (item: Card) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });

  const measure = () => {
    const box = scroller.current;
    if (!box) return;
    setEdges({
      start: box.scrollLeft <= 4,
      end: box.scrollLeft + box.clientWidth >= box.scrollWidth - 4,
    });
  };

  useEffect(() => {
    const box = scroller.current;
    if (!box) return;

    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(box);
    window.addEventListener("resize", measure);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [items]);

  const page = (direction: number) => {
    const box = scroller.current;
    if (!box) return;
    box.scrollBy({ left: direction * box.clientWidth * 0.9, behavior: "smooth" });
  };

  return (
    <section className="rail">
      <div className="section-head rail-head">
        <h2>{title}</h2>
        <div className="rail-controls" aria-label={`Scroll ${title} anime`}>
          <button
            className="rail-arrow start"
            type="button"
            aria-label="Scroll left"
            title="Scroll left"
            disabled={edges.start}
            onClick={() => page(-1)}
          >
            <Icon name="arrowRight" size={18} />
          </button>
          <button
            className="rail-arrow end"
            type="button"
            aria-label="Scroll right"
            title="Scroll right"
            disabled={edges.end}
            onClick={() => page(1)}
          >
            <Icon name="arrowRight" size={18} />
          </button>
        </div>
      </div>
      <div className="rail-wrap">
        <div className="rail-scroll" ref={scroller} onScroll={measure}>
          {items.map((item) => {
            const seen = progress?.get(item.url);
            const percent = seen && seen.duration ? Math.min(100, (seen.time / seen.duration) * 100) : 0;
            return (
              <div className="rail-item" key={item.url}>
                <button className="rail-card" type="button" onClick={() => open(item)}>
                  <span className="poster">
                    <Img src={item.image} />
                    <span className="poster-caption">
                      {item.episode ? <span className="badge">EP {item.episode}</span> : null}
                      <span className="card-name" title={item.name}>
                        {item.name}
                      </span>
                    </span>
                    {percent > 0 && (
                      <span className="pbar">
                        <i style={{ width: `${percent}%` }} />
                      </span>
                    )}
                  </span>
                </button>
                {onRemove && (
                  <button
                    className="rail-remove"
                    type="button"
                    aria-label={`Remove ${item.name} from Continue watching`}
                    title="Remove from Continue watching"
                    onClick={() => onRemove(item)}
                  >
                    <Icon name="delete" size={18} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function HomeView({ open, resume }: { open: (url: string) => void; resume: (url: string, play: number) => void }) {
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

  return (
    <>
      {/* Local Continue watching stays independent from remote catalog request state. */}
      {watching.length > 0 && (
        <Rail
          title="Continue watching"
          items={watching}
          progress={seen}
          open={(item) => resume(animeUrlFor(item.url), episodeNumber(item.url))}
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
          {state.data.rails.map((rail) => (
            <Rail key={rail.title} title={rail.title} items={rail.items} open={(item) => open(item.url)} />
          ))}
        </>
      )}
    </>
  );
}

function SearchView({ query, open }: { query: string; open: (url: string) => void }) {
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

function BrowseView({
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
    <section className="results">
      <div className="section-head browse-head">
        <h2>All anime</h2>
        <div className="rail-controls" aria-label="Browse pages">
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
  );
}

function useAnimeRequest(url: string) {
  const requests = useRef(createLatestRequest<Anime>());
  const requestVersion = useRef(0);
  const [result, setResult] = useState<{ url: string; state: RequestState<Anime> }>({
    url,
    state: { status: "loading" },
  });
  const load = useCallback(() => fetchAnime(url), [url]);
  const start = useCallback(() => {
    const version = ++requestVersion.current;
    const publish = (state: RequestState<Anime>) => {
      setResult({ url, state });
      if (state.status !== "success") return;

      const loaded = state.data;
      // Classifications are supplemental: they must never delay the anime/episode data UI.
      void fetchFillerClassifications(url, loaded.name)
        .then((classifications) => {
          if (version !== requestVersion.current) return;
          setResult((current) => {
            if (
              current.url !== url ||
              current.state.status !== "success" ||
              current.state.data !== loaded
            ) {
              return current;
            }
            return {
              ...current,
              state: {
                status: "success",
                data: {
                  ...loaded,
                  episodes: loaded.episodes.map((item) => ({
                    ...item,
                    filler: classifications[item.number],
                  })),
                },
              },
            };
          });
        })
        .catch(() => {});
    };

    void requests.current.run(load, publish);
  }, [load, url]);

  useEffect(() => {
    start();
    return () => {
      requestVersion.current += 1;
      requests.current.cancel();
    };
  }, [start]);

  const state: RequestState<Anime> =
    result.url === url ? result.state : { status: "loading" };

  return { state, retry: start };
}

function AnimeView({
  url,
  episodeQuery,
  episodePage,
  onEpisodeQueryChange,
  onEpisodePageChange,
  play,
}: {
  url: string;
  episodeQuery: string;
  episodePage: number;
  onEpisodeQueryChange: (query: string) => void;
  onEpisodePageChange: (page: number) => void;
  play: (number: number) => void;
}) {
  const { state, retry } = useAnimeRequest(url);
  const data = state.status === "success" ? state.data : null;

  const seen = useMemo(() => new Map(readProgress().map((item) => [item.url, item])), [data]);
  const normalizedQuery = episodeQuery.trim().toLocaleLowerCase();
  const filteredEpisodes = useMemo(() => {
    const episodes = data?.episodes ?? [];
    return normalizedQuery
      ? episodes.filter((item) =>
          `${item.number} episode ${item.number} الحلقة ${item.number} ${item.name}`
            .toLocaleLowerCase()
            .includes(normalizedQuery)
        )
      : episodes;
  }, [data, normalizedQuery]);
  const pageCount = Math.max(1, Math.ceil(filteredEpisodes.length / EPISODES_PER_PAGE));
  const activePage = Math.min(episodePage, pageCount);
  const startIndex = (activePage - 1) * EPISODES_PER_PAGE;
  const visibleEpisodes = useMemo(
    () => filteredEpisodes.slice(startIndex, startIndex + EPISODES_PER_PAGE),
    [filteredEpisodes, startIndex]
  );
  const firstVisible = filteredEpisodes.length ? startIndex + 1 : 0;
  const lastVisible = Math.min(startIndex + EPISODES_PER_PAGE, filteredEpisodes.length);

  if (!data || data.url !== url) {
    return state.status === "error"
      ? <ErrorState message={state.message} onRetry={retry} />
      : <AnimeSkeleton />;
  }

  const first = data.episodes[0]?.number ?? 1;

  return (
    <div className="anime-page">
      <section className="anime-head">
        <Img className="poster-lg" src={data.image} />
        <div className="anime-info">
          <h1>{data.name}</h1>
          <div className="meta">
            <span>{data.episodes.length} episodes</span>
            {data.genres.map((genre) => (
              <span className="genre" key={genre}>
                {genre}
              </span>
            ))}
          </div>
          <p className="desc">{data.description}</p>
          <div className="anime-actions">
            <button className="primary" type="button" onClick={() => play(first)} disabled={!data.episodes.length}>
              <Icon name="play" size={18} />
              Play episode {first}
            </button>
          </div>
        </div>
      </section>

      <section className="episodes">
        <div className="episodes-toolbar">
          <div className="section-head">
            <h2>Episodes</h2>
            <span className="count">{data.episodes.length}</span>
          </div>
          <label className="episode-search">
            <input
              type="search"
              value={episodeQuery}
              onChange={(event) => onEpisodeQueryChange(event.currentTarget.value)}
              placeholder="Search by episode number or title…"
              aria-label="Search episodes by number or title"
            />
          </label>
        </div>

        {visibleEpisodes.length ? (
          <div className="ep-grid">
            {visibleEpisodes.map((item) => (
              <EpisodeCard
                key={item.number}
                animeUrl={url}
                animeName={data.name}
                fallbackImage={data.image}
                item={item}
                current={false}
                progress={seen.get(item.url)}
                onPlay={play}
                layout="grid"
              />
            ))}
          </div>
        ) : (
          <div className="empty-state compact">
            <h2>No episodes found</h2>
            <p>Try another episode number or title.</p>
          </div>
        )}

        {filteredEpisodes.length > EPISODES_PER_PAGE && (
          <nav className="episode-pagination" aria-label="Episode pages">
            <button
              className="ghost episode-page-arrow is-previous"
              type="button"
              aria-label="Previous episodes"
              disabled={activePage <= 1}
              onClick={() => onEpisodePageChange(Math.max(1, activePage - 1))}
            >
              <Icon name="arrowRight" size={18} />
            </button>
            <span className="episode-pagination-info" aria-live="polite">
              <span
                className="episode-range"
                aria-label={`Episodes ${firstVisible} to ${lastVisible} of ${filteredEpisodes.length}`}
              >
                {firstVisible}–{lastVisible} / {filteredEpisodes.length}
              </span>
              <span className="episode-page-number" aria-label={`Page ${activePage} of ${pageCount}`}>
                {activePage} / {pageCount}
              </span>
            </span>
            <button
              className="ghost episode-page-arrow"
              type="button"
              aria-label="Next episodes"
              disabled={activePage >= pageCount}
              onClick={() => onEpisodePageChange(Math.min(pageCount, activePage + 1))}
            >
              <Icon name="arrowRight" size={18} />
            </button>
          </nav>
        )}
      </section>
    </div>
  );
}

function WatchView({
  url,
  number,
  open,
  back,
}: {
  url: string;
  number: number;
  open: (number: number) => void;
  back: () => void;
}) {
  const { state, retry } = useAnimeRequest(url);
  const data = state.status === "success" ? state.data : null;
  const [side, setSide] = useState<HTMLDivElement | null>(null);
  const [episodeQuery, setEpisodeQuery] = useState("");
  const [sidebarPage, setSidebarPage] = useState(1);
  const [progressRevision, setProgressRevision] = useState(0);
  const onProgressSaved = useCallback(() => {
    setProgressRevision((revision) => revision + 1);
  }, []);

  const filteredEpisodes = useMemo(() => {
    const query = normalizeEpisodeNumberQuery(episodeQuery);
    if (!query) return data?.episodes ?? [];
    if (!/^\d+$/.test(query)) return [];
    return (data?.episodes ?? []).filter((item) => String(item.number).includes(query));
  }, [data, episodeQuery]);

  const sidebarPageCount = Math.max(1, Math.ceil(filteredEpisodes.length / WATCH_SIDEBAR_PAGE_SIZE));
  const activeSidebarPage = Math.min(sidebarPage, sidebarPageCount);
  const visibleSidebarEpisodes = filteredEpisodes.slice(
    (activeSidebarPage - 1) * WATCH_SIDEBAR_PAGE_SIZE,
    activeSidebarPage * WATCH_SIDEBAR_PAGE_SIZE
  );

  useEffect(() => {
    setEpisodeQuery("");
    setSidebarPage(1);
  }, [url]);

  useEffect(() => {
    if (!data || episodeQuery) return;
    const episodeIndex = data.episodes.findIndex((item) => item.number === number);
    if (episodeIndex >= 0) setSidebarPage(Math.floor(episodeIndex / WATCH_SIDEBAR_PAGE_SIZE) + 1);
  }, [data, number, episodeQuery]);

  // Keep the active episode visible in the sidebar without scrolling the page.
  useEffect(() => {
    if (!side) return;
    const card = side.querySelector<HTMLElement>(".is-current");
    side.scrollTop = card
      ? card.offsetTop - side.clientHeight / 2 + card.clientHeight / 2
      : 0;
  }, [number, data, side, visibleSidebarEpisodes]);

  const seen = useMemo(
    () => new Map(readProgress().map((item) => [item.url, item])),
    [data, number, progressRevision]
  );

  if (state.status === "error") {
    return <ErrorState message={state.message} onRetry={retry} />;
  }
  if (!data) return <WatchSkeleton />;

  const index = data.episodes.findIndex((item) => item.number === number);
  const current = data.episodes[index];
  if (!current) return <p className="notice">Episode not found.</p>;

  const previous = data.episodes[index - 1];
  const next = data.episodes[index + 1];

  return (
    <div className="watch-page">
      <div className="watch-bar">
        <button className="ghost back" type="button" onClick={back} aria-label="Back to anime" title="Back to anime">
          <Icon name="arrowRight" size={16} />
        </button>
        <div className="watch-title">
          <h1>Episode {current.number}</h1>
          <span>{episodeTitle(current.name, current.number)}</span>
        </div>
        <div className="watch-nav">
          <button className="ghost" type="button" disabled={!previous} onClick={() => previous && open(previous.number)}>
            Previous
          </button>
          <button className="ghost" type="button" disabled={!next} onClick={() => next && open(next.number)}>
            Next
          </button>
        </div>
      </div>

      <div className="watch-layout">
        <div className="watch-main">
          <Player
            url={current.url}
            animeName={data.name}
            animeImage={data.image}
            episode={current}
            next={next}
            onNext={(item) => open(item.number)}
            onProgressSaved={onProgressSaved}
          />
        </div>
        <aside className="watch-side">
          <div className="section-head">
            <h2>Episodes</h2>
            <span className="count">{data.episodes.length}</span>
            <label className="side-episode-search">
              <input
                type="search"
                inputMode="numeric"
                value={episodeQuery}
                onChange={(event) => {
                  setEpisodeQuery(event.currentTarget.value);
                  setSidebarPage(1);
                }}
                placeholder="Episode #"
                aria-label="Search episodes by number"
              />
            </label>
          </div>
          <div className="side-list" ref={setSide}>
            {visibleSidebarEpisodes.length ? visibleSidebarEpisodes.map((item) => (
              <EpisodeCard
                key={item.number}
                animeUrl={url}
                animeName={data.name}
                fallbackImage={data.image}
                item={item}
                current={item.number === current.number}
                progress={seen.get(item.url)}
                onPlay={open}
                layout="sidebar"
                thumbnailRoot={side}
              />
            )) : (
              <div className="side-episode-empty" role="status">
                No episodes found
              </div>
            )}
          </div>
          {filteredEpisodes.length > WATCH_SIDEBAR_PAGE_SIZE && (
            <div className="side-pagination" aria-label="Episode list pages">
              <button type="button" className="ghost" disabled={activeSidebarPage <= 1} onClick={() => setSidebarPage((page) => Math.max(1, page - 1))}>Previous</button>
              <span>{activeSidebarPage} / {sidebarPageCount}</span>
              <button type="button" className="ghost" disabled={activeSidebarPage >= sidebarPageCount} onClick={() => setSidebarPage((page) => Math.min(sidebarPageCount, page + 1))}>Next</button>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
