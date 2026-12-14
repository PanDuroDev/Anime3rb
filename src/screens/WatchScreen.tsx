import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Player from "../components/Player";
import EpisodeCard, { episodeTitle } from "../components/EpisodeCard";
import { Icon } from "../components/Icon";
import { readProgress, setEpisodeManualWatched, type Anime, type Episode } from "../lib/api";
import { armEpisodeAutoplay } from "../lib/episode-autoplay";
import { canonicalWorkIdFromMetadata, type ProgressIdentityFields } from "../lib/media-identity";
import { ErrorState } from "../components/Catalog";
import { WatchSkeleton } from "./ScreenStates";
import { useAnimeRequest } from "./useAnimeRequest";
import { englishDescription, englishGenres, westernDigits } from "../lib/english-text";

const WATCH_SIDEBAR_PAGE_SIZE = 24;

function progressIdentityFor(
  data: Anime,
  item: { id?: string; url: string },
): ProgressIdentityFields {
  const providerId = data.provider ?? "anime3rb";
  return {
    providerId,
    mediaId: data.id ?? providerId + ":" + data.url,
    canonicalWorkId: canonicalWorkIdFromMetadata(data.metadata),
    playbackItemId: item.id ?? providerId + ":" + item.url,
    mediaUrl: data.url,
  };
}

const normalizeEpisodeNumberQuery = (query: string) => westernDigits(query).trim();

export type WatchScreenProps = {
  url: string;
  episodeNumber?: number;
  seasonNumber?: number;
  mediaId?: string;
  onSelectEpisode?: (number: number, seasonNumber?: number) => void;
  onBack: () => void;
};

export default function WatchScreen({
  url,
  episodeNumber,
  seasonNumber,
  mediaId,
  onSelectEpisode,
  onBack,
}: WatchScreenProps) {
  const { state, retry } = useAnimeRequest(url);
  const data = state.status === "success" ? state.data : null;
  const [side, setSide] = useState<HTMLDivElement | null>(null);
  const [episodeQuery, setEpisodeQuery] = useState("");
  const [sidebarPage, setSidebarPage] = useState(1);
  const [progressRevision, setProgressRevision] = useState(0);
  // The player saves every few seconds; re-reading all progress and
  // re-rendering the whole page each time was wasted work. Sidebar progress
  // bars refresh at most every 30 s.
  const lastProgressRefresh = useRef(0);
  const onProgressSaved = useCallback(() => {
    const now = Date.now();
    if (now - lastProgressRefresh.current < 30_000) return;
    lastProgressRefresh.current = now;
    setProgressRevision((revision) => revision + 1);
  }, []);

  const seasonEpisodes = useMemo(() => {
    if (!data) return [];
    if (seasonNumber === undefined) return data.episodes;
    const season = data.seasons?.find((item) => item.number === seasonNumber);
    return season?.episodes ?? data.episodes.filter((item) => item.seasonNumber === seasonNumber);
  }, [data, seasonNumber]);

  const filteredEpisodes = useMemo(() => {
    const query = normalizeEpisodeNumberQuery(episodeQuery);
    if (!query) return seasonEpisodes;
    if (!/^\d+$/.test(query)) return [];
    return seasonEpisodes.filter((item) => String(item.number).includes(query));
  }, [seasonEpisodes, episodeQuery]);

  const sidebarPageCount = Math.max(1, Math.ceil(filteredEpisodes.length / WATCH_SIDEBAR_PAGE_SIZE));
  const activeSidebarPage = Math.min(sidebarPage, sidebarPageCount);
  const visibleSidebarEpisodes = filteredEpisodes.slice(
    (activeSidebarPage - 1) * WATCH_SIDEBAR_PAGE_SIZE,
    activeSidebarPage * WATCH_SIDEBAR_PAGE_SIZE
  );

  useEffect(() => {
    setEpisodeQuery("");
    setSidebarPage(1);
  }, [url, seasonNumber]);

  useEffect(() => {
    if (!data || episodeQuery) return;
    const episodeIndex = seasonEpisodes.findIndex((item) => item.number === episodeNumber);
    if (episodeIndex >= 0) setSidebarPage(Math.floor(episodeIndex / WATCH_SIDEBAR_PAGE_SIZE) + 1);
  }, [data, episodeNumber, episodeQuery, seasonEpisodes]);

  // Keep the active episode visible in the sidebar without scrolling the page.
  useEffect(() => {
    if (!side) return;
    const card = side.querySelector<HTMLElement>(".is-current");
    if (!card) {
      side.scrollTop = 0;
      return;
    }
    // Measure against the list itself: offsetTop is relative to the nearest
    // positioned ancestor, which differs between the desktop and phone layouts
    // and previously scrolled the current episode out of view on phones.
    const cardTop = card.getBoundingClientRect().top - side.getBoundingClientRect().top + side.scrollTop;
    const centered = cardTop - side.clientHeight / 2 + card.clientHeight / 2;
    side.scrollTop = Math.max(0, Math.min(centered, side.scrollHeight - side.clientHeight));
  }, [episodeNumber, seasonNumber, data, side, visibleSidebarEpisodes]);

  const seen = useMemo(
    () => new Map(readProgress().map((item) => [item.url, item])),
    [data, episodeNumber, progressRevision]
  );

  if (state.status === "error") {
    return <ErrorState message={state.message} onRetry={retry} />;
  }
  if (!data) return <WatchSkeleton />;

  if (mediaId) {
    const movie = data.kind === "movie" && data.id === mediaId ? data.playbackItem : null;
    if (!movie) {
      return <p className="notice" role="status">Movie playback is unavailable.</p>;
    }
    const playbackEpisode: Episode = {
      id: movie.id,
      number: movie.number,
      name: movie.title,
      url: movie.url,
    };
    return (
      <div className="watch-page">
        <div className="watch-bar">
          <button className="ghost back" type="button" onClick={onBack} aria-label="Back to movie" title="Back to movie">
            <Icon name="chevron-right" size={18} />
          </button>
          <div className="watch-title">
            <h1>{data.name}</h1>
            <span>Movie</span>
          </div>
        </div>
        <div className="watch-layout">
          <div className="watch-main">
            <Player
              url={playbackEpisode.url}
              animeName={data.name}
              animeImage={data.image}
              episode={playbackEpisode}
              onNext={() => {}}
              isMediaOnly
              progressName={data.name}
              progressIdentity={progressIdentityFor(data, playbackEpisode)}
              onProgressSaved={onProgressSaved}
            />
          </div>
        </div>
      </div>
    );
  }

  const index = seasonEpisodes.findIndex((item) => item.number === episodeNumber);
  const current = seasonEpisodes[index];
  if (!current) return <p className="notice" role="status">Episode not found.</p>;

  const selectEpisode = (number: number, itemSeasonNumber?: number | null) => {
    const targetSeasonNumber = itemSeasonNumber ?? seasonNumber;
    if (targetSeasonNumber === undefined) onSelectEpisode?.(number);
    else onSelectEpisode?.(number, targetSeasonNumber);
  };

  const globalIndex = data.episodes.findIndex((item) =>
    current.id && item.id ? item.id === current.id : item.url === current.url
  );
  const description = englishDescription(data.description, data.metadata?.synopsis);
  const genres = englishGenres(data.genres);
  const previous = globalIndex > 0 ? data.episodes[globalIndex - 1] : undefined;
  const next = globalIndex >= 0 ? data.episodes[globalIndex + 1] : undefined;

  return (
    <div className="watch-page">
      <div className="watch-bar">
        <button className="ghost back" type="button" onClick={onBack} aria-label="Back to anime" title="Back to anime">
          <Icon name="chevron-right" size={18} />
        </button>
        <div className="watch-title">
          <span className="watch-series">{data.name}</span>
          <h1>Episode {current.number}</h1>
          <span>{episodeTitle(current.name, current.number)}</span>
        </div>
        <nav className="watch-nav" aria-label="Episode navigation">
          <button className="ghost" type="button" disabled={!previous || !onSelectEpisode} onClick={() => {
            if (!previous) return;
            armEpisodeAutoplay(previous.url);
            selectEpisode(previous.number, previous.seasonNumber);
          }}>
            <span className="watch-nav-icon is-previous"><Icon name="chevron-right" size={16} /></span>
            Previous
          </button>
          <button className="ghost" type="button" disabled={!next || !onSelectEpisode} onClick={() => {
            if (!next) return;
            armEpisodeAutoplay(next.url);
            selectEpisode(next.number, next.seasonNumber);
          }}>
            Next
            <span className="watch-nav-icon"><Icon name="chevron-right" size={16} /></span>
          </button>
        </nav>
      </div>

      <div className="watch-layout">
        <div className="watch-main">
          <Player
            url={current.url}
            animeName={data.name}
            animeImage={data.image}
            episode={current}
            next={next}
            onNext={(item) => selectEpisode(item.number, item.seasonNumber)}
            progressIdentity={progressIdentityFor(data, current)}
            onProgressSaved={onProgressSaved}
          />
          <section className="watch-details" aria-labelledby="watch-details-heading">
            <h2 id="watch-details-heading">About this anime</h2>
            {genres.length > 0 && (
              <ul className="watch-details-genres" aria-label="Genres">
                {genres.map((genre) => <li key={genre}>{genre}</li>)}
              </ul>
            )}
            {description && <p className="watch-details-desc">{description}</p>}
          </section>
        </div>
        <aside className="watch-side" aria-labelledby="watch-episodes-heading">
          <div className="section-head">
            <h2 id="watch-episodes-heading">Episodes</h2>
            <span className="count">{seasonEpisodes.length}</span>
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
          <div className="side-list" ref={setSide} role="group" aria-label={`Episodes for ${data.name}`}>
            {visibleSidebarEpisodes.length ? visibleSidebarEpisodes.map((item) => (
              <EpisodeCard
                key={item.id ?? `${item.seasonNumber ?? "unknown"}:${item.number}:${item.url}`}
                animeUrl={url}
                animeName={data.name}
                fallbackImage={data.image}
                item={item}
                current={item.id && current.id
                  ? item.id === current.id
                  : item.number === current.number && item.seasonNumber === current.seasonNumber}
                progress={seen.get(item.url)}
                onPlay={(number, itemSeasonNumber) =>
                  selectEpisode(number, itemSeasonNumber)}
                onToggleWatched={(watched) => {
                  setEpisodeManualWatched({
                    url: item.url,
                    name: `Episode ${item.number}`,
                    anime: data.name,
                    image: data.image,
                    ...progressIdentityFor(data, item),
                  }, watched);
                  setProgressRevision((revision) => revision + 1);
                }}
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
            <nav className="side-pagination" aria-label="Episode list pages">
              <button type="button" className="ghost" disabled={activeSidebarPage <= 1} onClick={() => setSidebarPage((page) => Math.max(1, page - 1))}>Previous</button>
              <span>{activeSidebarPage} / {sidebarPageCount}</span>
              <button type="button" className="ghost" disabled={activeSidebarPage >= sidebarPageCount} onClick={() => setSidebarPage((page) => Math.min(sidebarPageCount, page + 1))}>Next</button>
            </nav>
          )}
        </aside>
      </div>
    </div>
  );
}
