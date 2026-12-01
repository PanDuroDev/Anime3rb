import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Player from "./components/Player";
import EpisodeCard, { episodeTitle } from "./components/EpisodeCard";
import UpdateBanner from "./components/UpdateBanner";
import { Icon } from "./components/Icon";
import { Img } from "./components/Img";
import {
  Anime,
  fillerClassifications as fetchFillerClassifications,
  anime as fetchAnime,
  readProgress,
} from "./lib/api";
import { createLatestRequest, type RequestState } from "./lib/request-lifecycle";
import { animeUrlForEpisode as animeUrlFor, episodeNumber } from "./lib/episode-url";
import HomeScreen from "./screens/HomeScreen";
import SearchScreen from "./screens/SearchScreen";
import BrowseScreen from "./screens/BrowseScreen";
import { ErrorState } from "./components/Catalog";

type View =
  | { kind: "home" }
  | { kind: "search"; query: string }
  | { kind: "browse"; page: number }
  | { kind: "anime"; url: string }
  | { kind: "watch"; url: string; number: number };

const normalizeEpisodeNumberQuery = (query: string) =>
  query
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .trim();

const EPISODES_PER_PAGE = 25;
const WATCH_SIDEBAR_PAGE_SIZE = 24;

export default function App() {
  const [view, setView] = useState<View>({ kind: "home" });
  const [query, setQuery] = useState("");

  const go = (next: View) => {
    setView(next);
    window.scrollTo({ top: 0 });
  };

  // Home rails mix episodes and titles: an episode card goes straight to the watch page.
  const openCard = (url: string) => {
    if (url.includes("/episode/")) go({ kind: "watch", url: animeUrlFor(url), number: episodeNumber(url) });
    else go({ kind: "anime", url });
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const text = query.trim();
    if (text) go({ kind: "search", query: text });
  };

  return (
    <div className="app">
      <header className={`topbar${view.kind === "watch" ? " is-watch" : ""}`}>
        <button className="brand" type="button" onClick={() => go({ kind: "home" })}>
          <span className="brand-dot"><Icon name="play" size={15} /></span> Anime<b>3rb</b>
        </button>
        {view.kind !== "watch" && (
          <form className="searchbox" onSubmit={submit}>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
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
            onClick={() => go({ kind: "browse", page: 1 })}
          >
            Browse
          </button>
        </nav>
      </header>

      <main>
        {view.kind === "home" && (
          <HomeScreen open={openCard} resume={(url, play) => go({ kind: "watch", url, number: play })} />
        )}
        {view.kind === "search" && <SearchScreen query={view.query} open={openCard} />}
        {view.kind === "browse" && (
          <BrowseScreen page={view.page} open={openCard} onPage={(page) => go({ kind: "browse", page })} />
        )}
        {view.kind === "anime" && (
          <AnimeView url={view.url} play={(number) => go({ kind: "watch", url: view.url, number })} />
        )}
        {view.kind === "watch" && (
          <WatchView
            url={view.url}
            number={view.number}
            open={(number) => go({ kind: "watch", url: view.url, number })}
            back={() => go({ kind: "anime", url: view.url })}
          />
        )}
      </main>
      <UpdateBanner />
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

function AnimeView({ url, play }: { url: string; play: (number: number) => void }) {
  const { state, retry } = useAnimeRequest(url);
  const data = state.status === "success" ? state.data : null;
  const [episodeQuery, setEpisodeQuery] = useState("");
  const [episodePage, setEpisodePage] = useState(1);

  useEffect(() => {
    setEpisodeQuery("");
    setEpisodePage(1);
  }, [url]);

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
              onChange={(event) => {
                setEpisodeQuery(event.currentTarget.value);
                setEpisodePage(1);
              }}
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
              onClick={() => setEpisodePage((page) => Math.max(1, page - 1))}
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
              onClick={() => setEpisodePage((page) => Math.min(pageCount, page + 1))}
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
