import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";
import { Img } from "./Img";
import { animeMetadata, type Card, type Progress } from "../lib/api";
import { getPreference } from "../lib/preferences";
import { filterLabeledAdultItems } from "../lib/content-visibility";
import { canonicalAnimeUrlFromEpisode } from "../lib/continue-watching";
import { animeSlugFromUrl } from "../lib/routes";
import { usePersonalLibrary } from "../lib/use-personal-library";
import type { PersonalLibraryAnime } from "../lib/use-personal-library";
import FavoriteButton from "./FavoriteButton";
import { mediaIdentityKey } from "../lib/media-identity";
import { useDragScroll } from "../lib/use-drag-scroll";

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
  return url ? { url, name: item.name, image: item.image } : null;
}

function maturityLookupForCard(item: Card): { url: string; name: string; provider: string } | null {
  const anime = watchlistAnimeForCard(item);
  if (!anime) return null;
  return {
    url: anime.url,
    name: anime.name || item.name,
    provider: item.providerId ?? anime.providerId ?? "anime3rb",
  };
}

/** Resolve visibility before rendering cards so adult titles never flash. */
function useVisibleCatalogItems(items: Card[]): Card[] | null {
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
    }).then((visible) => {
      if (!cancelled) setResolved({ key, hideAdultContent, items: visible });
    }).catch(() => {
      // A failed metadata service is unclassified, so retain the catalogue.
      if (!cancelled) setResolved({ key, hideAdultContent, items: stableItems });
    });

    return () => { cancelled = true; };
  }, [hideAdultContent, stableItems, key]);

  if (!hideAdultContent || stableItems.length === 0) return stableItems;
  return resolved?.key === key && resolved.hideAdultContent ? resolved.items : null;
}

/** Where a card's long-press (or right-click) menu was asked for. */
type CardMenuAt = { key: string; x: number; y: number };

/** Opens the card menu at the press point; returns null when the card has no actions. */
function cardMenuRequest(event: ReactMouseEvent, key: string, enabled: boolean): CardMenuAt | null {
  if (!enabled) return null;
  event.preventDefault();
  const box = event.currentTarget.getBoundingClientRect();
  // Keyboard context-menu keys report 0,0: use the card's centre instead.
  const fromKeyboard = event.clientX === 0 && event.clientY === 0;
  return {
    key,
    x: fromKeyboard ? box.left + box.width / 2 : event.clientX,
    y: fromKeyboard ? box.top + box.height / 2 : event.clientY,
  };
}

const MENU_MARGIN = 8;

/**
 * A macOS-style context menu that opens at the press point and flips to stay
 * on screen. Pressing anywhere outside it, scrolling, resizing or Escape
 * closes it; the outside press only closes it and never reaches the page.
 */
function CardContextMenu({
  anime,
  x,
  y,
  onClose,
}: {
  anime: PersonalLibraryAnime;
  x: number;
  y: number;
  onClose: () => void;
}) {
  const library = usePersonalLibrary();
  const favorite = library.has("favorites", anime);
  const watchlisted = library.has("watchlist", anime);
  const menu = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number; origin: string } | null>(null);

  useLayoutEffect(() => {
    const box = menu.current;
    if (!box) return;
    const width = box.offsetWidth;
    const height = box.offsetHeight;
    const openLeft = x + width + MENU_MARGIN > window.innerWidth;
    const openUp = y + height + MENU_MARGIN > window.innerHeight;
    const clamp = (value: number, max: number) => Math.max(MENU_MARGIN, Math.min(value, max - MENU_MARGIN));
    setPlace({
      left: clamp(openLeft ? x - width : x, window.innerWidth - width),
      top: clamp(openUp ? y - height : y, window.innerHeight - height),
      origin: `${openUp ? "bottom" : "top"} ${openLeft ? "right" : "left"}`,
    });
  }, [x, y]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [onClose]);

  return createPortal(
    <div
      className="card-menu-layer"
      data-tauri-drag-region="false"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) { event.preventDefault(); onClose(); }
      }}
      onContextMenu={(event) => { event.preventDefault(); if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        ref={menu}
        className="card-context-menu"
        role="menu"
        aria-label={`Actions for ${anime.name}`}
        style={place
          ? { left: place.left, top: place.top, transformOrigin: place.origin }
          : { left: x, top: y, visibility: "hidden" }}
      >
        <p className="card-context-title" dir="auto" aria-hidden="true">{anime.name}</p>
        <button type="button" role="menuitem" onClick={() => {
          favorite ? library.remove("favorites", anime) : library.add("favorites", anime);
          onClose();
        }}>
          <span>{favorite ? "Remove from Favorites" : "Add to Favorites"}</span>
          <Icon name="heart" size={16} />
        </button>
        <button type="button" role="menuitem" onClick={() => {
          watchlisted ? library.remove("watchlist", anime) : library.add("watchlist", anime);
          onClose();
        }}>
          <span>{watchlisted ? "Remove from Watchlist" : "Add to Watchlist"}</span>
          <Icon name={watchlisted ? "check" : "plus"} size={16} />
        </button>
      </div>
    </div>,
    document.body,
  );
}

export function CardGrid({ items, open }: { items: Card[]; open: (url: string) => void }) {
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
              disabled={Boolean(item.providerId && item.providerId !== "anime3rb")}
              title={item.providerId && item.providerId !== "anime3rb"
                ? "Provider-specific navigation is not available yet"
                : undefined}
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
              <CardContextMenu anime={savedAnime} x={contextMenu.x} y={contextMenu.y} onClose={closeContextMenu} />
            )}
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
    const reducedMotion = typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollBy({
      left: direction * box.clientWidth * 0.9,
      behavior: reducedMotion ? "auto" : "smooth",
    });
  };

  return (
    <section className="rail">
      <div className="section-head rail-head">
        <h2 dir="auto">{title}</h2>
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
            const savedAnime = title === "Continue watching" ? null : watchlistAnimeForCard(item);
            const inWatchlist = savedAnime ? library.has("watchlist", savedAnime) : false;
            return (
              <div className="rail-item" key={item.url}>
                <button
                  onContextMenu={(event) => {
                    const request = cardMenuRequest(event, item.url, Boolean(savedAnime));
                    if (request) setContextMenu(request);
                  }}
                  className="rail-card"
                  type="button"
                  disabled={Boolean(item.providerId && item.providerId !== "anime3rb")}
                  title={item.providerId && item.providerId !== "anime3rb"
                    ? "Provider-specific navigation is not available yet"
                    : undefined}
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
                {savedAnime && contextMenu?.key === item.url && (
                  <CardContextMenu anime={savedAnime} x={contextMenu.x} y={contextMenu.y} onClose={closeContextMenu} />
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

