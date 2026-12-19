import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ContextMenu, contextMenuPoint, type ContextMenuPoint } from "../../ui/ContextMenu";
import EpisodeDownloadMenu, { useDownloadItems } from "./EpisodeDownloadMenu";
import { EmptyState } from "../../ui/EmptyState";
import { Icon } from "../../ui/Icon";
import { Poster } from "../../ui/Poster";
import { ShelfArrows, useShelfScroller } from "../../ui/Shelf";
import { Img } from "../Img";
import { anime, animeMetadata, loadProviderRegistry, type Card, type Progress } from "../../lib/api";
import { getPreference } from "../../lib/preferences";
import { filterFromRememberedVerdicts, filterLabeledAdultItems } from "../../lib/content-visibility";
import { canonicalAnimeUrlFromEpisode } from "../../lib/continue-watching";
import { animeUrlForEpisode } from "../../lib/episode-url";
import { animeSlugFromUrl } from "../../lib/routes";
import { usePersonalLibrary } from "../../lib/use-personal-library";
import type { PersonalLibraryAnime } from "../../lib/use-personal-library";
import FavoriteButton from "./FavoriteButton";
import { isOpenableProvider, mediaIdentityFromUrl, mediaIdentityKey, providerIdFromUrl } from "../../lib/media-identity";
import { setRegisteredProviderIds } from "../../lib/provider-definitions";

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

export function cardNeedsWorkResolution(item: Card): boolean {
  const identity = mediaIdentityFromUrl(item.url);
  if (identity.providerId === "legacy" || identity.providerId === "anime3rb") return false;
  return item.episode !== undefined && item.episode !== null
    || identity.mediaId.startsWith("akwam:episode:")
    || identity.mediaId.startsWith("qesset:episode:")
    || identity.mediaId.startsWith("wyn:video:")
    || (identity.providerId === "arabseed" && item.name.includes("الحلقة"));
}

/** The URL identity before resolving an episode to the work it belongs to. */
function animeIdentityForCard(item: Card): PersonalLibraryAnime | null {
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

/** Never save an episode card under its episode-page identity. */
export function watchlistAnimeForCard(item: Card): PersonalLibraryAnime | null {
  return cardNeedsWorkResolution(item) ? null : animeIdentityForCard(item);
}

export async function resolveAnimeForCard(item: Card): Promise<PersonalLibraryAnime | null> {
  if (!cardNeedsWorkResolution(item)) return animeIdentityForCard(item);
  const identity = mediaIdentityFromUrl(item.url);
  const providerId = item.providerId ?? identity.providerId;
  if (!providerId || providerId === "legacy") return null;
  const detail = await anime(item.url, providerId);
  const canonicalIdentity = mediaIdentityFromUrl(detail.url);
  return {
    url: detail.url,
    name: detail.name || item.name,
    image: detail.image || item.image,
    providerId: detail.provider || canonicalIdentity.providerId || providerId,
    mediaId: detail.id || canonicalIdentity.mediaId,
  };
}

/** The title a Continue watching card belongs to: the card itself is an episode. */
function watchedTitleForCard(item: Card, seen: Progress | undefined): PersonalLibraryAnime | null {
  const anime = watchlistAnimeForCard(item);
  const url = canonicalAnimeUrlFromEpisode(item.url) ?? seen?.mediaUrl;
  return anime && url ? { ...anime, url } : null;
}

function maturityLookupForCard(item: Card): { url: string; name: string; provider: string } | null {
  const anime = animeIdentityForCard(item);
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
  const opensVideo = isWatching || cardNeedsWorkResolution(item) || (item.episode !== undefined && item.episode !== null) || item.url.includes("/episode/");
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
  open: (url?: string) => void;
  library: ReturnType<typeof usePersonalLibrary>;
  shelf?: boolean;
  /** Where it was left, for a Continue watching card. */
  watched?: { progress?: Progress };
  onRemove?: () => void;
  children?: ReactNode;
}) {
  const [menu, setMenu] = useState<ContextMenuPoint | null>(null);
  const [resolvedAnime, setResolvedAnime] = useState<PersonalLibraryAnime | null>(null);
  const [resolvingAnime, setResolvingAnime] = useState(false);
  const closeMenu = useCallback(() => setMenu(null), []);
  // Episode cards are resolved only when the person saves or opens their menu.
  // Doing it during render would issue a network request for every visible episode.
  const basicAnime = watched ? null : watchlistAnimeForCard(item);
  const savedAnime = resolvedAnime ?? basicAnime;
  const basicMenuAnime = watched ? watchedTitleForCard(item, watched.progress) : basicAnime;
  const menuAnime = resolvedAnime ?? basicMenuAnime;
  const needsResolution = cardNeedsWorkResolution(item);
  const inWatchlist = savedAnime ? library.has("watchlist", savedAnime) : false;
  const seen = watched?.progress;
  const percent = seen?.duration ? Math.min(100, (seen.time / seen.duration) * 100) : 0;
  const kind = shelf ? "rail" : "catalog";

  const resolveMenuAnime = async (): Promise<PersonalLibraryAnime | null> => {
    if (menuAnime) return menuAnime;
    if (!needsResolution || resolvingAnime) return null;
    setResolvingAnime(true);
    try {
      const resolved = await resolveAnimeForCard(item);
      if (resolved) setResolvedAnime(resolved);
      return resolved;
    } catch {
      // A failed provider lookup must not create a second, episode-only library title.
      return null;
    } finally {
      setResolvingAnime(false);
    }
  };

  const toggleWatchlist = async () => {
    const target = savedAnime ?? await resolveMenuAnime();
    if (!target) return;
    if (library.has("watchlist", target)) library.remove("watchlist", target);
    else library.add("watchlist", target);
  };
  return (
    <div className={shelf ? "rail-item" : "catalog-card"}>
      <button
        onContextMenu={(event) => {
          if (!menuAnime && !needsResolution) return;
          event.preventDefault();
          const point = contextMenuPoint(event);
          if (menuAnime) setMenu(point);
          else void resolveMenuAnime().then((resolved) => { if (resolved) setMenu(point); });
        }}
        className={shelf ? "rail-card" : "card"}
        type="button"
        disabled={!isOpenableProvider(item.providerId ?? mediaIdentityFromUrl(item.url).providerId)}
        onClick={() => {
          closeMenu();
          if (!watched && needsResolution) {
            void resolveMenuAnime().then((resolved) => {
              if (resolved) open(resolved.url);
            });
          } else {
            open();
          }
        }}
      >
        <Poster art={<Img src={item.image} />} badge={item.episode ? `EP ${item.episode}` : null} name={item.name} percent={percent} />
      </button>
      {!watched && (savedAnime || needsResolution) && (
        <button
          className={`${kind}-watchlist`}
          type="button"
          aria-label={resolvingAnime ? "Resolving title" : inWatchlist ? "Remove from Watchlist" : "Add to Watchlist"}
          aria-pressed={inWatchlist}
          disabled={resolvingAnime}
          title={inWatchlist ? `Remove ${item.name} from Watchlist` : `Add ${item.name} to Watchlist`}
          onClick={() => { void toggleWatchlist(); }}
        >
          <Icon name={inWatchlist ? "check" : "plus"} size={16} />
        </button>
      )}
      {!item.episode && !needsResolution && savedAnime && (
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

// The Home screen imports this module eagerly. Start the backend registry read
// during app startup so the separately lazy-loaded Watchlist screen sees disabled
// providers as unavailable on its first render too. Anime3rb is mandatory, so an
// empty or malformed response is treated as an unavailable registry, not a list.
const applyProviderRegistry = (entries: Awaited<ReturnType<typeof loadProviderRegistry>>) => {
  if (Array.isArray(entries) && entries.some((entry) => entry.id === "anime3rb")) {
    setRegisteredProviderIds(entries.map((entry) => entry.id));
  }
};
const providerAvailability = Promise.resolve()
  .then(() => loadProviderRegistry())
  .then(applyProviderRegistry)
  .catch(() => undefined);

/** Re-render catalog cards once the backend has supplied the enabled provider set. */
function useProviderAvailability() {
  const [, setRegistryVersion] = useState(0);
  useEffect(() => {
    let active = true;
    void providerAvailability.then(() => loadProviderRegistry()).then((entries) => {
      applyProviderRegistry(entries);
      if (active) setRegistryVersion((version) => version + 1);
    }).catch(() => {
      // Until the registry is reachable, retain the build's known provider list.
    });
    return () => { active = false; };
  }, []);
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
  useProviderAvailability();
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
        <AnimeCard key={mediaIdentityKey(item, item.url)} item={item} library={library} open={(url) => open(url ?? item.url)}>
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
  useProviderAvailability();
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
              open={(url) => open(url ? { ...item, url } : item)}
              onRemove={onRemove && (() => onRemove(item))}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
