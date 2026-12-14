import { useEffect, useRef, useState } from "react";
import { episodeCatalogThumbnail } from "../lib/api";
import type { Episode, FillerStatus, Progress } from "../lib/api";
import { Img } from "./Img";
import { Icon } from "./Icon";
import { isEpisodeCompleted } from "../lib/episode-progress.js";
import { hasArabic } from "../lib/english-text";

/**
 * "Episode 1071 - Luffy's Peak" reads better as just "Luffy's Peak" next to the
 * episode label. A plain "Episode N" or any non-English name becomes empty so
 * the card shows only its English episode label.
 */
export const episodeTitle = (name: string, number: number) => {
  if (hasArabic(name)) return "";
  return name.replace(new RegExp(`^Episode\\s*${number}\\s*[-–—:]?\\s*`, "i"), "").trim();
};

const FILLER_LABELS: Record<FillerStatus, string> = {
  filler: "Filler",
  mixed: "Mixed",
  "anime-canon": "Anime Canon",
  canon: "Manga Canon",
  disputed: "Disputed",
};

type ArtworkObserverGroup = {
  observer: IntersectionObserver;
  callbacks: Map<Element, () => void>;
};

// Share one observer per scroll root instead of creating hundreds of observers in long lists.
const artworkObservers = new Map<Element | null, ArtworkObserverGroup>();

function observeArtwork(target: Element, root: Element | null, onVisible: () => void) {
  if (typeof IntersectionObserver === "undefined") {
    onVisible();
    return () => {};
  }

  let group = artworkObservers.get(root);
  if (!group) {
    const callbacks = new Map<Element, () => void>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const callback = callbacks.get(entry.target);
          if (!callback) continue;
          callbacks.delete(entry.target);
          observer.unobserve(entry.target);
          callback();
        }
        if (!callbacks.size) {
          observer.disconnect();
          artworkObservers.delete(root);
        }
      },
      { root, rootMargin: "180px 0px" }
    );
    group = { observer, callbacks };
    artworkObservers.set(root, group);
  }

  group.callbacks.set(target, onVisible);
  group.observer.observe(target);

  return () => {
    const current = artworkObservers.get(root);
    if (!current) return;
    current.callbacks.delete(target);
    current.observer.unobserve(target);
    if (!current.callbacks.size) {
      current.observer.disconnect();
      artworkObservers.delete(root);
    }
  };
}

function EpisodeArtwork({
  animeUrl,
  animeName,
  episodeNumber,
  fallbackImage,
  root,
}: {
  animeUrl: string;
  animeName: string;
  episodeNumber: number;
  fallbackImage: string;
  root?: Element | null;
}) {
  const target = useRef<HTMLSpanElement>(null);
  const [image, setImage] = useState("");
  const [imageLoaded, setImageLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setImage("");
    setImageLoaded(false);
    setFailed(false);
    const node = target.current;
    if (!node) return;

    let live = true;
    const stopObserving = observeArtwork(node, root ?? null, () => {
      episodeCatalogThumbnail(animeUrl, animeName, episodeNumber)
        .then((result) => {
          if (!live) return;
          if (result) setImage(result);
          else setFailed(true);
        })
        .catch(() => {
          if (live) setFailed(true);
        });
    });

    return () => {
      live = false;
      stopObserving();
    };
  }, [animeUrl, animeName, episodeNumber, root]);

  return (
    <span ref={target} className="ep-artwork" aria-hidden="true">
      <Img src={fallbackImage} className="ep-artwork-fallback" />
      {image && !failed && (
        <img
          className={`ep-artwork-image${imageLoaded ? " is-loaded" : ""}`}
          src={image}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={() => setImageLoaded(true)}
          onError={() => {
            setImageLoaded(false);
            setFailed(true);
            setImage("");
          }}
        />
      )}
    </span>
  );
}

export default function EpisodeCard({
  animeUrl,
  animeName,
  fallbackImage,
  item,
  current,
  progress,
  onPlay,
  onToggleWatched,
  layout = "grid",
  thumbnailRoot,
}: {
  animeUrl: string;
  animeName: string;
  fallbackImage: string;
  item: Episode;
  current: boolean;
  progress?: Progress;
  onPlay: (number: number, seasonNumber?: number) => void;
  onToggleWatched?: (watched: boolean) => void;
  layout?: "grid" | "sidebar";
  thumbnailRoot?: Element | null;
}) {
  const title = episodeTitle(item.name, item.number);
  const percent = progress?.duration ? Math.min(100, (progress.time / progress.duration) * 100) : 0;
  const watched = isEpisodeCompleted(
    progress?.time ?? 0,
    progress?.duration ?? 0,
    progress?.manualWatched
  );
  return (
    <div
      className={`ep-card${current ? " is-current" : ""}${layout === "grid" ? " is-grid" : ""}${layout === "sidebar" ? " is-sidebar" : ""}`}
    >
      <button
        className={`ep-card-play${current ? " is-current" : ""}`}
        type="button"
        aria-current={current ? "true" : undefined}
        onClick={() => item.seasonNumber === undefined || item.seasonNumber === null
          ? onPlay(item.number)
          : onPlay(item.number, item.seasonNumber)}
      >
        <span className="ep-thumb">
          <EpisodeArtwork
            animeUrl={animeUrl}
            animeName={animeName}
            episodeNumber={item.number}
            fallbackImage={fallbackImage}
            root={thumbnailRoot}
          />
          <span className="ep-play-glyph" aria-hidden="true"><Icon name="play" size={18} /></span>
          {percent > 0 && (
            <span className="ep-bar">
              <i style={{ width: `${percent}%` }} />
            </span>
          )}
        </span>
        <span className="ep-text">
          <span className="ep-num">
            Episode {item.number}
            {watched && <span className="ep-done">Watched</span>}
            {item.filler && (
              <span
                className={`filler-tag is-${item.filler.status}`}
                title={`Source: ${item.filler.sources.join(", ")}${item.filler.sourceCount ? ` · ${item.filler.sourceCount} references` : ""}${item.filler.note ? `\n${item.filler.note}` : ""}`}
                aria-label={`Filler classification: ${FILLER_LABELS[item.filler.status]}`}
              >
                {FILLER_LABELS[item.filler.status]}
              </span>
            )}
          </span>
          {title && <span className="ep-name">{title}</span>}
        </span>
      </button>
      <button
        className={`ep-status-toggle${watched ? " is-watched" : ""}`}
        type="button"
        aria-label={watched ? `Mark episode ${item.number} as unwatched` : `Mark episode ${item.number} as watched`}
        aria-pressed={watched}
        title={watched ? "Mark as unwatched" : "Mark as watched"}
        onClick={() => onToggleWatched?.(!watched)}
      >
        <Icon name="check" size={16} />
      </button>
    </div>
  );
}

