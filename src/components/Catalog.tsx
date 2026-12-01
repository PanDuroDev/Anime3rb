import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { Img } from "./Img";
import type { Card, Progress } from "../lib/api";
import { canonicalAnimeUrlFromEpisode } from "../lib/continue-watching";
import { animeSlugFromUrl } from "../lib/routes";
import { usePersonalLibrary } from "../lib/use-personal-library";
import type { PersonalLibraryAnime } from "../lib/use-personal-library";
import FavoriteButton from "./FavoriteButton";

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

function watchlistAnimeForCard(item: Card): PersonalLibraryAnime | null {
  const url = animeSlugFromUrl(item.url) ? item.url : canonicalAnimeUrlFromEpisode(item.url);
  return url ? { url, name: item.name, image: item.image } : null;
}

export function CardGrid({ items, open }: { items: Card[]; open: (url: string) => void }) {
  const library = usePersonalLibrary();
  return (
    <div className="grid">
      {items.map((item) => {
        const savedAnime = watchlistAnimeForCard(item);
        const inWatchlist = savedAnime ? library.has("watchlist", savedAnime.url) : false;
        return (
          <div className="catalog-card" key={item.url}>
            <button className="card" type="button" onClick={() => open(item.url)}>
              <span className="poster">
                <Img src={item.image} />
                <span className="poster-caption">
                  {item.episode ? <span className="badge">EP {item.episode}</span> : null}
                  <span className="card-name" title={item.name}>{item.name}</span>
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
                  ? library.remove("watchlist", savedAnime.url)
                  : library.add("watchlist", savedAnime)}
              >
                {inWatchlist ? "Saved" : "Watchlist"}
              </button>
            )}
            {!item.episode && savedAnime && (
              <FavoriteButton anime={savedAnime} className="card-favorite" />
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
}: {
  title: string;
  items: Card[];
  open: (item: Card) => void;
  progress?: Map<string, Progress>;
  onRemove?: (item: Card) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });
  const library = usePersonalLibrary();

  const measure = () => {
    const box = scroller.current;
    if (!box) return;
    const isRtl = getComputedStyle(box).direction === "rtl";
    const maxScroll = Math.max(0, box.scrollWidth - box.clientWidth);
    // Chromium/WebView reports RTL scrollLeft from 0 down to -maxScroll.
    const logicalScrollLeft = isRtl ? -box.scrollLeft : box.scrollLeft;
    const position = Math.min(maxScroll, Math.max(0, logicalScrollLeft));
    setEdges({
      start: position <= 4,
      end: position >= maxScroll - 4,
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
    const reducedMotion = typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const isRtl = getComputedStyle(box).direction === "rtl";
    box.scrollBy({
      left: direction * (isRtl ? -1 : 1) * box.clientWidth * 0.9,
      behavior: reducedMotion ? "auto" : "smooth",
    });
  };

  return (
    <section className="rail">
      <div className="section-head rail-head">
        <h2>{title}</h2>
        <div className="rail-controls" role="group" aria-label={`Scroll ${title} shelf`}>
          <button
            className="rail-arrow start"
            type="button"
            aria-label={`Scroll ${title} shelf to start`}
            title={`Scroll ${title} shelf to start`}
            disabled={edges.start}
            onClick={() => page(-1)}
          >
            <Icon name="arrowRight" size={18} />
          </button>
          <button
            className="rail-arrow end"
            type="button"
            aria-label={`Scroll ${title} shelf to end`}
            title={`Scroll ${title} shelf to end`}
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
            const savedAnime = title === "Continue watching" ? null : watchlistAnimeForCard(item);
            const inWatchlist = savedAnime ? library.has("watchlist", savedAnime.url) : false;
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
                {savedAnime && (
                  <button
                    className="rail-watchlist"
                    type="button"
                    aria-label={inWatchlist ? "Remove from Watchlist" : "Add to Watchlist"}
                    aria-pressed={inWatchlist}
                    title={(inWatchlist ? "Remove " : "Add ") + item.name + " " + (inWatchlist ? "from" : "to") + " Watchlist"}
                    onClick={() => inWatchlist
                      ? library.remove("watchlist", savedAnime.url)
                      : library.add("watchlist", savedAnime)}
                  >
                    {inWatchlist ? "Saved" : "Watchlist"}
                  </button>
                )}
                {!item.episode && savedAnime && (
                  <FavoriteButton anime={savedAnime} className="rail-favorite" />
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

