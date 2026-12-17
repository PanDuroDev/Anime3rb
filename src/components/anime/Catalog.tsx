import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ContextMenu, contextMenuPoint, type ContextMenuPoint } from "../../ui/ContextMenu";
import EpisodeDownloadMenu, { useDownloadItems } from "./EpisodeDownloadMenu";
import { EmptyState } from "../../ui/EmptyState";
import { Icon } from "../../ui/Icon";
import { Poster } from "../../ui/Poster";
import { ShelfArrows, useShelfScroller } from "../../ui/Shelf";
import { Img } from "../Img";
import { animeMetadata, type Card, type Progress } from "../../lib/api";
import { getPreference } from "../../lib/preferences";
import { filterFromRememberedVerdicts, filterLabeledAdultItems } from "../../lib/content-visibility";
import { canonicalAnimeUrlFromEpisode } from "../../lib/continue-watching";
import { animeUrlForEpisode } from "../../lib/episode-url";
import { animeSlugFromUrl } from "../../lib/routes";
import { usePersonalLibrary } from "../../lib/use-personal-library";
import type { PersonalLibraryAnime } from "../../lib/use-personal-library";
import FavoriteButton from "./FavoriteButton";
import { isOpenableProvider, mediaIdentityFromUrl, mediaIdentityKey, providerIdFromUrl } from "../../lib/media-identity";

function SkeletonCards({ count }: { count: number }) {
  return Array.from({ length: count }, (_, index) => (
    <div className="card-skeleton" aria-hidden="true" key={index}>
      <span className="skeleton-poster" />
      <span className="skeleton-line" />
    </div>
  ));
}

export function CardSkeletonGrid({ count }: { count: number }) {
  return (
    <div className="grid skeleton-grid" aria-hidden="true">
      <SkeletonCards count={count} />
    </div>
  );
}

export function HomeSkeleton() {
  return (
    <div className="home-skeleton" role="status" aria-label="Loading home page">
      {[0, 1, 2].map((row) => (
        <section className="rail" key={row} aria-hidden="true">
          <div className="section-head"><span className="skeleton-heading" /></div>
          <div className="skeleton-row"><SkeletonCards count={7} /></div>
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

/**
 * Resolve visibility before rendering cards so adult titles never flash.
 * With `early`, a list whose cards are mostly known shows those at once, and
 * the few that are new join when their answers arrive.
 */
export function useVisibleCatalogItems(items: Card[], early = false): Card[] | null {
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
  return filterFromRememberedVerdicts(stableItems, maturityKeyForCard, early ? 0.5 : 1);
}

/** The card menu: Favorites, Watchlist and an episode's download, in the app's shared context menu. */
function CardContextMenu({
  item,
  anime,
  isWatching = false,
  x,
  y,
  onClose,
}: {
  item: Card;
  anime: PersonalLibraryAnime;
  /** A Continue watching card: it opens an episode or a movie, and `anime` is its title. */
  isWatching?: boolean;
  x: number;
  y: number;
  onClose: () => void;
}) {
  const library = usePersonalLibrary();
  const favorite = library.has("favorites", anime);
  const watchlisted = library.has("watchlist", anime);
  const [choosing, setChoosing] = useState(false);
  const downloadItems = useDownloadItems(item.url, () => setChoosing(true));
  // Every other card opens its title's page, not a video.
  const opensVideo = isWatching || item.url.includes("/episode/");
  if (choosing) {
    // Elsewhere an episode's title is found from its address; Akwam answers the address itself.
    const titleUrl = isWatching ? anime.url
      : providerIdFromUrl(item.url) === "anime3rb" ? animeUrlForEpisode(item.url) : item.url;
    const title = item.episode ? `${item.name} · Episode ${item.episode}` : item.name;
    return <EpisodeDownloadMenu url={item.url} titleUrl={titleUrl} title={title} x={x} y={y} onClose={onClose} />;
  }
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
        ...(opensVideo ? downloadItems : []),
      ]}
    />
  );
}

/**
 * One anime: its poster, the button that saves it to the Watchlist, its heart,
 * and the menu a right click or a long press opens. `shelf` is the size used
 * in a sideways row.
 */
function AnimeCard({ item, open, library, shelf = false, watched, onRemove, children }: {
  item: Card;
  open: () => void;
  library: ReturnType<typeof usePersonalLibrary>;
  shelf?: boolean;
  /** Where it was left, for a Continue watching card. */
  watched?: { progress?: Progress };
  onRemove?: () => void;
  children?: ReactNode;
}) {
  const [menu, setMenu] = useState<ContextMenuPoint | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  // Continue watching keeps its cards clear: Favorites and Watchlist are only in the menu.
  const savedAnime = watched ? null : watchlistAnimeForCard(item);
  const menuAnime = watched ? watchedTitleForCard(item, watched.progress) : savedAnime;
  const inWatchlist = savedAnime ? library.has("watchlist", savedAnime) : false;
  const seen = watched?.progress;
  const percent = seen?.duration ? Math.min(100, (seen.time / seen.duration) * 100) : 0;
  const kind = shelf ? "rail" : "catalog";
  return (
    <div className={shelf ? "rail-item" : "catalog-card"}>
      <button
        onContextMenu={(event) => {
          if (!menuAnime) return;
          event.preventDefault();
          setMenu(contextMenuPoint(event));
        }}
        className={shelf ? "rail-card" : "card"}
        type="button"
        disabled={!isOpenableProvider(item.providerId)}
        onClick={() => { closeMenu(); open(); }}
      >
        <Poster art={<Img src={item.image} />} badge={item.episode ? `EP ${item.episode}` : null} name={item.name} percent={percent} />
      </button>
      {savedAnime && (
        <button
          className={`${kind}-watchlist`}
          type="button"
          aria-label={inWatchlist ? "Remove from Watchlist" : "Add to Watchlist"}
          aria-pressed={inWatchlist}
          title={inWatchlist ? `Remove ${item.name} from Watchlist` : `Add ${item.name} to Watchlist`}
          onClick={() => inWatchlist
            ? library.remove("watchlist", savedAnime)
            : library.add("watchlist", savedAnime)}
        >
          <Icon name={inWatchlist ? "check" : "plus"} size={16} />
        </button>
      )}
      {!item.episode && savedAnime && (
        <FavoriteButton anime={savedAnime} className={shelf ? "rail-favorite" : "card-favorite"} />
      )}
      {menuAnime && menu && (
        <CardContextMenu item={item} anime={menuAnime} isWatching={Boolean(watched)} x={menu.x} y={menu.y} onClose={closeMenu} />
      )}
      {onRemove && (
        <button
          className="rail-remove"
          type="button"
          aria-label={`Remove ${item.name} from Continue watching`}
          title="Remove from Continue watching"
          onClick={onRemove}
        >
          <Icon name="delete" size={18} />
        </button>
      )}
      {children}
    </div>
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
  const visibleItems = useVisibleCatalogItems(items);

  if (visibleItems === null) {
    return (
      <div className="grid skeleton-grid" role="status" aria-busy="true" aria-label="Checking content visibility">
        <SkeletonCards count={Math.min(Math.max(items.length, 3), 10)} />
      </div>
    );
  }
  if (visibleItems.length === 0) {
    return (
      <EmptyState compact title="No titles to show">
        All available titles are hidden by your content visibility settings.
      </EmptyState>
    );
  }

  return (
    <div className="grid">
      {visibleItems.map((item) => (
        <AnimeCard key={mediaIdentityKey(item, item.url)} item={item} library={library} open={() => open(item.url)}>
          {footer?.(item)}
        </AnimeCard>
      ))}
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
  /** Given for Continue watching: where each card was left. */
  progress?: Map<string, Progress>;
  onRemove?: (item: Card) => void;
  /** Opens the full list behind this shelf (for example a Browse genre). */
  onSeeAll?: () => void;
}) {
  const library = usePersonalLibrary();
  const visibleItems = useVisibleCatalogItems(items, true);
  const { scroller, edges, page } = useShelfScroller(visibleItems);

  if (visibleItems === null) {
    return (
      <section className="rail" aria-busy="true">
        <div className="section-head rail-head"><h2 dir="auto">{title}</h2></div>
        <div className="skeleton-row" aria-hidden="true">
          <SkeletonCards count={Math.min(Math.max(items.length, 3), 7)} />
        </div>
      </section>
    );
  }
  if (visibleItems.length === 0) return null;

  return (
    <section className="rail">
      <div className="section-head rail-head">
        <h2 dir="auto" title={title}>{title}</h2>
        {onSeeAll && (
          <button className="rail-see-all" type="button" onClick={onSeeAll} aria-label={`See all ${title}`}>
            See all
          </button>
        )}
        <ShelfArrows title={title} edges={edges} page={page} always />
      </div>
      <div className="rail-wrap">
        <div className="rail-scroll" {...scroller}>
          {visibleItems.map((item) => (
            <AnimeCard
              key={item.url}
              shelf
              item={item}
              library={library}
              watched={progress && { progress: progress.get(item.url) }}
              open={() => open(item)}
              onRemove={onRemove && (() => onRemove(item))}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
