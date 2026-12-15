import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import ContextMenu, { contextMenuPoint } from "./ContextMenu";
import EpisodeDownloadMenu from "./EpisodeDownloadMenu";
import { Icon } from "./Icon";
import { Img } from "./Img";
import { animeMetadata, type Card, type Progress } from "../lib/api";
import { getPreference } from "../lib/preferences";
import { filterFromRememberedVerdicts, filterLabeledAdultItems } from "../lib/content-visibility";
import { canonicalAnimeUrlFromEpisode } from "../lib/continue-watching";
import { canDownloadEpisode, downloadEpisode, removeEpisode, useEpisodeDownloads } from "../lib/episode-downloads";
import { animeSlugFromUrl } from "../lib/routes";
import { usePersonalLibrary } from "../lib/use-personal-library";
import type { PersonalLibraryAnime } from "../lib/use-personal-library";
import FavoriteButton from "./FavoriteButton";
import { isOpenableProvider, mediaIdentityFromUrl, mediaIdentityKey, providerIdFromUrl } from "../lib/media-identity";
import { glideBy, useDragScroll } from "../lib/use-drag-scroll";

export function ErrorState({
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

function SkeletonCard() {
  return (
    <div className="card-skeleton" aria-hidden="true">
      <span className="skeleton-poster" />
      <span className="skeleton-line" />
    </div>
  );
}

export function CardSkeletonGrid({ count }: { count: number }) {
  return (
    <div className="grid skeleton-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => <SkeletonCard key={index} />)}
    </div>
  );
}

export function HomeSkeleton() {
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

export function watchlistAnimeForCard(item: Card): PersonalLibraryAnime | null {
  if (item.providerId && item.mediaId) {
    return {
      url: item.url,
      name: item.name,
      image: item.image,
      providerId: item.providerId,
      mediaId: item.mediaId,
      canonicalWorkId: item.canonicalWorkId,
    };
  }
  const url = animeSlugFromUrl(item.url) ? item.url : canonicalAnimeUrlFromEpisode(item.url);
  if (url) return { url, name: item.name, image: item.image };
  // Cards from non-Anime3rb providers carry no identity from the backend; their URL
  // names the provider and the work, so they can be saved like Anime3rb ones.
  const providerId = providerIdFromUrl(item.url);
  if (!providerId || providerId === "anime3rb") return null;
  const identity = mediaIdentityFromUrl(item.url);
  return {
    url: item.url,
    name: item.name,
    image: item.image,
    providerId: identity.providerId,
    mediaId: identity.mediaId,
  };
}

/** The title a Continue watching card belongs to: the card itself is an episode. */
function watchedTitleForCard(item: Card, seen: Progress | undefined): PersonalLibraryAnime | null {
  const anime = watchlistAnimeForCard(item);
  const url = canonicalAnimeUrlFromEpisode(item.url) ?? seen?.mediaUrl;
  return anime && url ? { ...anime, url } : null;
}

function maturityLookupForCard(item: Card): { url: string; name: string; provider: string } | null {
  const anime = watchlistAnimeForCard(item);
  if (!anime) return null;
  return {
    url: anime.url,
    name: anime.name || item.name,
    provider: item.providerId ?? anime.providerId ?? providerIdFromUrl(anime.url) ?? "anime3rb",
  };
}

function maturityKeyForCard(item: Card): string | null {
  const target = maturityLookupForCard(item);
  return target ? target.provider + ":" + target.url : null;
}

/** Resolve visibility before rendering cards so adult titles never flash. */
export function useVisibleCatalogItems(items: Card[]): Card[] | null {
  const hideAdultContent = getPreference("hideAdultContent");
  const key = JSON.stringify(items);
  const stableItems = useMemo(() => items.map((item) => ({ ...item })), [key]);
  const [resolved, setResolved] = useState<{
    key: string;
    hideAdultContent: boolean;
    items: Card[];
  } | null>(null);

  useEffect(() => {
    if (!hideAdultContent || stableItems.length === 0) {
      setResolved({ key, hideAdultContent, items: stableItems });
      return;
    }

    let cancelled = false;
    setResolved(null);
    void filterLabeledAdultItems(stableItems, async (item) => {
      const target = maturityLookupForCard(item);
      return target ? animeMetadata(target.url, target.name, target.provider) : null;
    }, 4, maturityKeyForCard).then((visible) => {
      if (!cancelled) setResolved({ key, hideAdultContent, items: visible });
    }).catch(() => {
      // A failed metadata service is unclassified, so retain the catalogue.
      if (!cancelled) setResolved({ key, hideAdultContent, items: stableItems });
    });

    return () => { cancelled = true; };
  }, [hideAdultContent, stableItems, key]);

  if (!hideAdultContent || stableItems.length === 0) return stableItems;
  if (resolved?.key === key && resolved.hideAdultContent) return resolved.items;
  // Cards seen before show at once from remembered verdicts.
  return filterFromRememberedVerdicts(stableItems, maturityKeyForCard);
}

/** Where a card's long-press (or right-click) menu was asked for. */
type CardMenuAt = { key: string; x: number; y: number };

/** Opens the card menu at the press point; returns null when the card has no actions. */
function cardMenuRequest(event: ReactMouseEvent, key: string, enabled: boolean): CardMenuAt | null {
  if (!enabled) return null;
  event.preventDefault();
  return { key, ...contextMenuPoint(event) };
}

/** The card menu: Favorites, Watchlist and an episode's download, in the app's shared context menu. */
function CardContextMenu({
  item,
  anime,
  x,
  y,
  onClose,
}: {
  item: Card;
  anime: PersonalLibraryAnime;
  x: number;
  y: number;
  onClose: () => void;
}) {
  const library = usePersonalLibrary();
  const favorite = library.has("favorites", anime);
  const watchlisted = library.has("watchlist", anime);
  const downloads = useEpisodeDownloads();
  const [choosing, setChoosing] = useState(false);
  const saved = downloads.saved.find((entry) => entry.episode.url === item.url);
  const job = downloads.jobs.find((entry) => entry.episode.url === item.url);
  const canDownload = downloads.ready && !saved && (!job || job.status === "failed")
    && item.url.includes("/episode/") && canDownloadEpisode(item.url);
  if (choosing) return <EpisodeDownloadMenu url={item.url} name={item.name} x={x} y={y} onClose={onClose} />;
  return (
    <ContextMenu
      x={x}
      y={y}
      label={`Actions for ${anime.name}`}
      title={anime.name}
      onClose={onClose}
      items={[
        {
          label: favorite ? "Remove from Favorites" : "Add to Favorites",
          icon: "heart",
          onSelect: () => (favorite ? library.remove("favorites", anime) : library.add("favorites", anime)),
        },
        {
          label: watchlisted ? "Remove from Watchlist" : "Add to Watchlist",
          icon: watchlisted ? "check" : "plus",
          onSelect: () => (watchlisted ? library.remove("watchlist", anime) : library.add("watchlist", anime)),
        },
        ...(canDownload && job
          ? [{ label: "Try the download again", icon: "download" as const, onSelect: () => void downloadEpisode(job.anime, job.episode, job.res) }]
          : []),
        ...(canDownload && !job
          ? [{ label: "Download", icon: "download" as const, keepOpen: true, onSelect: () => setChoosing(true) }]
          : []),
        // A file that can't be deleted stays on the Downloads page, where it can be tried again.
        ...(saved
          ? [{ label: "Remove download", icon: "delete" as const, onSelect: () => void removeEpisode(saved).catch(() => undefined) }]
          : []),
      ]}
    />
  );
}

export function CardGrid({
  items,
  open,
  footer,
}: {
  items: Card[];
  open: (url: string) => void;
  /** Extra content under a card, such as the providers a search result is on. */
  footer?: (item: Card) => ReactNode;
}) {
  const library = usePersonalLibrary();
  const [contextMenu, setContextMenu] = useState<CardMenuAt | null>(null);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);
  const visibleItems = useVisibleCatalogItems(items);

  if (visibleItems === null) {
    return (
      <div className="grid skeleton-grid" role="status" aria-busy="true" aria-label="Checking content visibility">
        {Array.from({ length: Math.min(Math.max(items.length, 3), 10) }, (_, index) => (
          <SkeletonCard key={index} />
        ))}
      </div>
    );
  }
  if (visibleItems.length === 0) {
    return (
      <div className="empty-state compact" role="status">
        <h2>No titles to show</h2>
        <p>All available titles are hidden by your content visibility settings.</p>
      </div>
    );
  }

  return (
    <div className="grid">
      {visibleItems.map((item) => {
        const savedAnime = watchlistAnimeForCard(item);
        const cardKey = mediaIdentityKey(item, item.url);
        const inWatchlist = savedAnime ? library.has("watchlist", savedAnime) : false;
        return (
          <div className="catalog-card" key={cardKey}>
            <button
              onContextMenu={(event) => {
                const request = cardMenuRequest(event, cardKey, Boolean(savedAnime));
                if (request) setContextMenu(request);
              }}
              className="card"
              type="button"
              disabled={!isOpenableProvider(item.providerId)}
              onClick={() => { setContextMenu(null); open(item.url); }}
            >
              <span className="poster">
                <Img src={item.image} />
                <span className="poster-caption">
                  {item.episode ? <span className="badge">EP {item.episode}</span> : null}
                  <span className="card-name" dir="auto" title={item.name}>{item.name}</span>
                </span>
              </span>
            </button>
            {savedAnime && (
              <button
                className="catalog-watchlist"
                type="button"
                aria-label={inWatchlist ? "Remove from Watchlist" : "Add to Watchlist"}
                aria-pressed={inWatchlist}
                title={(inWatchlist ? "Remove " : "Add ") + item.name + " " + (inWatchlist ? "from" : "to") + " Watchlist"}
                onClick={() => inWatchlist
                  ? library.remove("watchlist", savedAnime)
                  : library.add("watchlist", savedAnime)}
              >
                <Icon name={inWatchlist ? "check" : "plus"} size={16} />
              </button>
            )}
            {!item.episode && savedAnime && (
              <FavoriteButton anime={savedAnime} className="card-favorite" />
            )}
            {savedAnime && contextMenu?.key === cardKey && (
              <CardContextMenu item={item} anime={savedAnime} x={contextMenu.x} y={contextMenu.y} onClose={closeContextMenu} />
            )}
            {footer?.(item)}
          </div>
        );
      })}
    </div>
  );
}

/** Horizontal shelf with arrow buttons and a hidden scrollbar. */
export function Rail({
  title,
  items,
  open,
  progress,
  onRemove,
  onSeeAll,
}: {
  title: string;
  items: Card[];
  open: (item: Card) => void;
  progress?: Map<string, Progress>;
  onRemove?: (item: Card) => void;
  /** Opens the full list behind this shelf (for example a Browse genre). */
  onSeeAll?: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });
  const [contextMenu, setContextMenu] = useState<CardMenuAt | null>(null);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);
  const library = usePersonalLibrary();
  const visibleItems = useVisibleCatalogItems(items);
  useDragScroll(scroller, Boolean(visibleItems?.length));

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
  }, [visibleItems]);

  if (visibleItems === null) {
    return (
      <section className="rail" aria-busy="true">
        <div className="section-head rail-head"><h2 dir="auto">{title}</h2></div>
        <div className="skeleton-row" aria-hidden="true">
          {Array.from({ length: Math.min(Math.max(items.length, 3), 7) }, (_, index) => (
            <SkeletonCard key={index} />
          ))}
        </div>
      </section>
    );
  }
  if (visibleItems.length === 0) return null;

  const page = (direction: number) => {
    const box = scroller.current;
    if (!box) return;
    glideBy(box, direction * box.clientWidth * 0.9);
  };

  return (
    <section className="rail">
      <div className="section-head rail-head">
        <h2 dir="auto" title={title}>{title}</h2>
        {onSeeAll && (
          <button className="rail-see-all" type="button" onClick={onSeeAll} aria-label={`See all ${title}`}>
            See all
          </button>
        )}
        <div className="rail-controls" role="group" aria-label={`Scroll ${title} shelf`}>
          <button
            className="rail-arrow start"
            type="button"
            aria-label={`Scroll ${title} left`}
            title={`Scroll ${title} left`}
            disabled={edges.start}
            onClick={() => page(-1)}
          >
            <Icon name="chevron-right" size={18} />
          </button>
          <button
            className="rail-arrow end"
            type="button"
            aria-label={`Scroll ${title} right`}
            title={`Scroll ${title} right`}
            disabled={edges.end}
            onClick={() => page(1)}
          >
            <Icon name="chevron-right" size={18} />
          </button>
        </div>
      </div>
      <div className="rail-wrap">
        <div className="rail-scroll" ref={scroller} onScroll={measure}>
          {visibleItems.map((item) => {
            const seen = progress?.get(item.url);
            const percent = seen && seen.duration ? Math.min(100, (seen.time / seen.duration) * 100) : 0;
            // Continue watching keeps its cards clear: Favorites and Watchlist are only in the menu.
            const isWatching = title === "Continue watching";
            const savedAnime = isWatching ? null : watchlistAnimeForCard(item);
            const menuAnime = isWatching ? watchedTitleForCard(item, seen) : savedAnime;
            const inWatchlist = savedAnime ? library.has("watchlist", savedAnime) : false;
            return (
              <div className="rail-item" key={item.url}>
                <button
                  onContextMenu={(event) => {
                    const request = cardMenuRequest(event, item.url, Boolean(menuAnime));
                    if (request) setContextMenu(request);
                  }}
                  className="rail-card"
                  type="button"
                  disabled={!isOpenableProvider(item.providerId)}
                  onClick={() => { setContextMenu(null); open(item); }}
                >
                  <span className="poster">
                    <Img src={item.image} />
                    <span className="poster-caption">
                      {item.episode ? <span className="badge">EP {item.episode}</span> : null}
                      <span className="card-name" dir="auto" title={item.name}>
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
                {savedAnime && (
                  <button
                    className="rail-watchlist"
                    type="button"
                    aria-label={inWatchlist ? "Remove from Watchlist" : "Add to Watchlist"}
                    aria-pressed={inWatchlist}
                    title={(inWatchlist ? "Remove " : "Add ") + item.name + " " + (inWatchlist ? "from" : "to") + " Watchlist"}
                    onClick={() => inWatchlist
                      ? library.remove("watchlist", savedAnime)
                      : library.add("watchlist", savedAnime)}
                  >
                    <Icon name={inWatchlist ? "check" : "plus"} size={16} />
                  </button>
                )}
                {!item.episode && savedAnime && (
                  <FavoriteButton anime={savedAnime} className="rail-favorite" />
                )}
                {menuAnime && contextMenu?.key === item.url && (
                  <CardContextMenu item={item} anime={menuAnime} x={contextMenu.x} y={contextMenu.y} onClose={closeContextMenu} />
                )}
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

