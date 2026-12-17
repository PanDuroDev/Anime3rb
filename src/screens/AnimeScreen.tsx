import { useEffect, useMemo, useState } from "react";
import EpisodeCard from "../components/EpisodeCard";
import { Icon } from "../components/Icon";
import { Img } from "../components/Img";
import { readProgress, setEpisodeManualWatched } from "../lib/api";
import { cleanSearchText } from "../lib/search-text";
import { usePersonalLibrary } from "../lib/use-personal-library";
import { CardGrid, ErrorState } from "../components/Catalog";
import { AnimeSkeleton } from "./ScreenStates";
import { useAnimeRequest } from "./useAnimeRequest";
import { englishDescription, englishGenres } from "../lib/english-text";
import FavoriteButton from "../components/FavoriteButton";
import BrowseSelect from "../components/BrowseSelect";
import { canonicalWorkIdFromMetadata } from "../lib/media-identity";
import AnimeThemes from "../components/AnimeThemes";

const EPISODES_PER_PAGE = 25;

const metadataStatusLabels: Record<string, string> = {
  current: "Currently Airing",
  finished: "Finished",
  upcoming: "Upcoming",
  unreleased: "Unreleased",
  tba: "To Be Announced",
};

const formatMetadataLabel = (value: string) =>
  value.replace(/[-_]+/g, " ").replace(/\b\w/g, (character) => character.toUpperCase());

export type AnimeScreenProps = {
  url: string;
  onSelectEpisode: (number: number, seasonNumber?: number) => void;
  onSelectMovie?: (mediaId: string) => void;
  episodeQuery?: string;
  episodePage?: number;
  onEpisodeQueryChange?: (query: string) => void;
  onEpisodePageChange?: (page: number) => void;
  onSelectRelatedAnime?: (url: string) => void;
  /** Back to the previous screen; the page had no way back but the sidebar. */
  onBack?: () => void;
};

export default function AnimeScreen({
  url,
  onSelectEpisode,
  onSelectMovie,
  episodeQuery: controlledEpisodeQuery,
  episodePage: controlledEpisodePage,
  onEpisodeQueryChange,
  onEpisodePageChange,
  onSelectRelatedAnime,
  onBack,
}: AnimeScreenProps) {
  const { state, retry } = useAnimeRequest(url);
  const library = usePersonalLibrary();
  const data = state.status === "success" ? state.data : null;
  const libraryItem = data ? {
    url: data.url,
    name: data.name,
    image: data.image,
    providerId: data.provider ?? "anime3rb",
    mediaId: data.id ?? data.url,
    canonicalWorkId: canonicalWorkIdFromMetadata(data.metadata),
  } : null;
  const [localEpisodeQuery, setLocalEpisodeQuery] = useState("");
  const [localEpisodePage, setLocalEpisodePage] = useState(1);
  const [progressRevision, setProgressRevision] = useState(0);
  const [selectedSeasonId, setSelectedSeasonId] = useState("");
  const episodeQuery = controlledEpisodeQuery ?? localEpisodeQuery;
  const episodePage = controlledEpisodePage ?? localEpisodePage;

  const changeEpisodeQuery = (next: string) => {
    if (onEpisodeQueryChange) {
      onEpisodeQueryChange(next);
    } else {
      setLocalEpisodeQuery(next);
      setLocalEpisodePage(1);
    }
  };
  const changeEpisodePage = (next: number) => {
    if (onEpisodePageChange) onEpisodePageChange(next);
    else setLocalEpisodePage(next);
  };

  useEffect(() => {
    setLocalEpisodeQuery("");
    setLocalEpisodePage(1);
    setSelectedSeasonId("");
  }, [url]);

  const seen = useMemo(
    () => new Map(readProgress().map((item) => [item.url, item])),
    [data, progressRevision]
  );
  const mediaKind = data?.kind ?? "anime";
  const seasons = data?.seasons ?? [];
  const selectedSeason = seasons.find((season) => season.id === selectedSeasonId) ?? seasons[0];
  const normalizedQuery = cleanSearchText(episodeQuery).toLocaleLowerCase();
  const filteredEpisodes = useMemo(() => {
    const episodes = mediaKind === "series" && selectedSeason
      ? selectedSeason.episodes
      : data?.episodes ?? [];
    return normalizedQuery
      ? episodes.filter((item) =>
          `${item.number} episode ${item.number} ${item.name}`
            .toLocaleLowerCase()
            .includes(normalizedQuery)
        )
      : episodes;
  }, [data, mediaKind, selectedSeason, normalizedQuery]);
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

  const firstEpisode = (mediaKind === "series" && selectedSeason
    ? selectedSeason.episodes
    : data.episodes)[0];
  const first = firstEpisode?.number ?? 1;
  const metadata = data.metadata;
  const description = englishDescription(data.description, metadata?.synopsis);
  const seasonLabel = metadata?.season ? formatMetadataLabel(metadata.season) : null;
  const statusLabel = metadata?.status
    ? metadataStatusLabels[metadata.status.toLowerCase()] ?? formatMetadataLabel(metadata.status)
    : null;
  const banner = metadata?.banner && /^https:\/\/media\.kitsu\.(app|io)\//.test(metadata.banner)
    ? metadata.banner
    : null;
  const sourceName = metadata?.provider ? formatMetadataLabel(metadata.provider) : null;
  const sourceUrl =
    metadata?.provider === "kitsu" && metadata.providerId
      ? `https://kitsu.io/anime/${encodeURIComponent(metadata.providerId)}`
      : null;

  return (
    <div className="anime-page">
      {onBack && (
        <button className="ghost back anime-back" type="button" onClick={onBack} aria-label="Back" title="Back">
          <Icon name="chevron-right" size={18} />
        </button>
      )}
      <section className={`anime-head is-spotlight${banner ? " has-banner" : ""}`} aria-labelledby="anime-heading">
        <div className="anime-head-art" aria-hidden="true">
          {banner
            ? <img src={banner} alt="" referrerPolicy="no-referrer" />
            : <Img src={data.image} fallbackSrc={metadata?.poster} className="anime-head-blur" />}
        </div>
        <Img className="poster-lg" src={data.image} fallbackSrc={metadata?.poster} alt={`Poster for ${data.name}`} />
        <div className="anime-info">
          <h1 id="anime-heading" dir="auto">{data.name}</h1>
          <div className="meta">
            <span>
              {mediaKind === "movie"
                ? "Movie"
                : mediaKind === "series" && seasons.length > 0
                  ? `${seasons.length} seasons`
                  : `${data.episodes.length} ${data.episodes.length === 1 ? "episode" : "episodes"}`}
            </span>
            {englishGenres(data.genres).map((genre) => (
              <span className="genre" key={genre} dir="auto">
                {genre}
              </span>
            ))}
          </div>
          {description && <p className="desc">{description}</p>}
          <div className="anime-actions">
            {mediaKind === "movie" ? (
              <button
                className="primary"
                type="button"
                onClick={() => data.id && onSelectMovie?.(data.id)}
                disabled={!data.id || !data.playbackItem || !onSelectMovie}
              >
                <Icon name="play" size={18} />
                Play movie
              </button>
            ) : (
              <button
                className="primary"
                type="button"
                onClick={() => {
                  if (mediaKind === "series" && selectedSeason) {
                    onSelectEpisode(first, selectedSeason.number);
                  } else {
                    onSelectEpisode(first);
                  }
                }}
                disabled={!firstEpisode}
              >
                <Icon name="play" size={18} />
                Play episode {first}
              </button>
            )}
            <button
              className="ghost watchlist-toggle"
              type="button"
              aria-pressed={library.has("watchlist", libraryItem!)}
              onClick={() => library.has("watchlist", libraryItem!)
                ? library.remove("watchlist", libraryItem!)
                : library.add("watchlist", libraryItem!)}
            >
              <Icon name={library.has("watchlist", libraryItem!) ? "check" : "plus"} size={16} />
              {library.has("watchlist", libraryItem!) ? "Remove from Watchlist" : "Add to Watchlist"}
            </button>
            <FavoriteButton
              anime={libraryItem!}
              className="anime-favorite"
              labelled
            />
          </div>
        </div>
        {metadata && (
          <dl className="anime-extra-meta" aria-label="Additional anime metadata">
            {typeof metadata.year === "number" && <div className="anime-extra-meta-item"><dt>Year</dt><dd>{metadata.year}</dd></div>}
            {metadata.season && <div className="anime-extra-meta-item"><dt>Season</dt><dd>{seasonLabel}</dd></div>}
            {metadata.studio?.trim() && <div className="anime-extra-meta-item"><dt>Studio</dt><dd>{metadata.studio}</dd></div>}
            {statusLabel && <div className="anime-extra-meta-item"><dt>Status</dt><dd>{statusLabel}</dd></div>}
            {typeof metadata.score === "number" && Number.isFinite(metadata.score) && <div className="anime-extra-meta-item"><dt>Score</dt><dd>{(metadata.score / 10).toFixed(1)} / 10</dd></div>}
            {sourceName && sourceUrl && <div className="anime-extra-meta-source"><a href={sourceUrl} target="_blank" rel="noreferrer">Source: {sourceName}</a></div>}
          </dl>
        )}
      </section>


      {mediaKind !== "movie" && (
      <section className="episodes" aria-labelledby="episodes-heading">
        <div className="episodes-toolbar">
          <div className="section-head">
            <h2 id="episodes-heading">Episodes</h2>
            <span className="count">
              {mediaKind === "series" && selectedSeason
                ? selectedSeason.episodes.length
                : data.episodes.length}
            </span>
            {mediaKind === "series" && seasons.length > 0 && (
              <div className="season-select">
                <BrowseSelect
                  label="Select season"
                  value={selectedSeason?.id ?? ""}
                  options={seasons.map((season) => ({ value: season.id, label: season.title }))}
                  onChange={(seasonId) => {
                    setSelectedSeasonId(seasonId);
                    changeEpisodePage(1);
                  }}
                />
              </div>
            )}
          </div>
          <label className="episode-search">
            <input
              type="search"
              value={episodeQuery}
              onChange={(event) => {
                changeEpisodeQuery(event.currentTarget.value);
              }}
              placeholder="Search by episode number or title…"
              aria-label="Search episodes by number or title"
              aria-controls="anime-episode-results"
            />
          </label>
        </div>

        {visibleEpisodes.length ? (
          <div className="ep-grid" id="anime-episode-results">
            {visibleEpisodes.map((item) => (
              <EpisodeCard
                key={item.id ?? `${item.seasonNumber ?? "unknown"}:${item.number}:${item.url}`}
                animeUrl={url}
                animeName={data.name}
                fallbackImage={data.image}
                item={item}
                current={false}
                progress={seen.get(item.url)}
                onPlay={onSelectEpisode}
                onToggleWatched={(watched) => {
                  setEpisodeManualWatched({
                    url: item.url,
                    name: `Episode ${item.number}`,
                    anime: data.name,
                    image: data.image,
                  }, watched);
                  setProgressRevision((revision) => revision + 1);
                }}
                layout="grid"
              />
            ))}
          </div>
        ) : (
          <div className="empty-state compact" role="status">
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
              onClick={() => changeEpisodePage(Math.max(1, activePage - 1))}
            >
              <Icon name="chevron-right" size={18} />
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
              onClick={() => changeEpisodePage(Math.min(pageCount, activePage + 1))}
            >
              <Icon name="chevron-right" size={18} />
            </button>
          </nav>
        )}
      </section>
      )}

      {/* Anime3rb calls many of its anime "series". */}
      {(mediaKind === "anime" || (mediaKind === "series" && (data.provider ?? "anime3rb") === "anime3rb")) && <AnimeThemes title={data.name} />}

      <section className="related-anime" aria-labelledby="related-anime-heading">
        <div className="section-head">
          <h2 id="related-anime-heading">Related anime</h2>
          {data.related?.length ? <span className="count">{data.related.length}</span> : null}
        </div>
        {data.related?.length ? (
          <>
            <CardGrid items={data.related} open={(relatedUrl) => onSelectRelatedAnime?.(relatedUrl)} />
          </>
        ) : (
          <div className="empty-state compact" role="status">
            <h3>No related anime available</h3>
            <p>Anime3rb did not provide verified suggestions for this title.</p>
          </div>
        )}
      </section>
    </div>
  );
}
