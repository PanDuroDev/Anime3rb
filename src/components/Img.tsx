import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { downloadedPoster } from "../lib/episode-downloads";
import { IS_MOBILE } from "../lib/platform";

// Anime3rb's image CDN requires its own referer, so image bytes are proxied through Rust,
// which also keeps them on the device. Defer that request until the poster approaches the
// viewport.
/** Enough for several pages; anything older comes back from the device. */
const CACHE_MAX_BYTES = (IS_MOBILE ? 12 : 24) * 1024 * 1024;
const cache = new Map<string, { url: string; size: number }>();
let cachedBytes = 0;
const requests = new Map<string, Promise<string>>();
const posterTargets = new Map<Element, () => void>();
let posterObserver: IntersectionObserver | null = null;

const wait = (milliseconds: number) =>
  new Promise((resolve) => window.setTimeout(resolve, milliseconds));

/** A provider's poster as text, for a profile picture. */
export async function loadPosterDataUrl(src: string): Promise<string> {
  const data = await invoke<string>("image", { url: src });
  // A proxy can occasionally return an HTML error page with HTTP 200.
  if (!data.startsWith("data:image/")) {
    throw new Error("The image server returned an invalid image.");
  }
  return data;
}

/**
 * Posters arrive as raw bytes (one length byte, the MIME type, the image) and
 * are shown through a Blob URL. They used to arrive as base64 data URLs: a
 * third larger, and up to 500 of them kept here as long strings.
 */
async function loadBlob(src: string): Promise<Blob> {
  const framed = new Uint8Array(await invoke<ArrayBuffer>("image_bytes", { url: src }));
  const mimeLength = framed[0] ?? 0;
  const mime = new TextDecoder().decode(framed.subarray(1, 1 + mimeLength));
  if (!mime.startsWith("image/") || framed.length <= 1 + mimeLength) {
    throw new Error("The image server returned an invalid image.");
  }
  return new Blob([framed.subarray(1 + mimeLength)], { type: mime });
}

async function loadImage(src: string) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await loadBlob(src);
    } catch (error) {
      lastError = error;
      if (attempt === 0) await wait(350);
    }
  }
  // Offline, a downloaded title still has its cover.
  const kept = await downloadedPoster(src).catch(() => null);
  if (kept) return kept;
  throw lastError;
}

function forget(src: string) {
  const kept = cache.get(src);
  if (!kept) return;
  cache.delete(src);
  cachedBytes -= kept.size;
  URL.revokeObjectURL(kept.url);
}

function remember(src: string, image: Blob): string {
  forget(src);
  const url = URL.createObjectURL(image);
  cache.set(src, { url, size: image.size });
  cachedBytes += image.size;
  for (const oldest of cache.keys()) {
    if (cachedBytes <= CACHE_MAX_BYTES || oldest === src) break;
    forget(oldest);
  }
  return url;
}

/** A poster in memory, marked as the last one used. */
function remembered(src: string): string | undefined {
  const kept = cache.get(src);
  if (!kept) return undefined;
  cache.delete(src);
  cache.set(src, kept);
  return kept.url;
}

function requestImage(src: string) {
  const pending = requests.get(src);
  if (pending) return pending;

  const request = loadImage(src)
    .then((image) => remember(src, image))
    .finally(() => requests.delete(src));

  requests.set(src, request);
  return request;
}

function observePoster(target: Element, onVisible: () => void) {
  if (typeof IntersectionObserver === "undefined") {
    onVisible();
    return () => {};
  }

  if (!posterObserver) {
    posterObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const callback = posterTargets.get(entry.target);
          if (!callback) continue;
          posterTargets.delete(entry.target);
          posterObserver?.unobserve(entry.target);
          callback();
        }
        if (!posterTargets.size) {
          posterObserver?.disconnect();
          posterObserver = null;
        }
      },
      { root: null, rootMargin: "200px 0px" }
    );
  }

  posterTargets.set(target, onVisible);
  posterObserver.observe(target);

  return () => {
    posterTargets.delete(target);
    posterObserver?.unobserve(target);
    if (!posterTargets.size) {
      posterObserver?.disconnect();
      posterObserver = null;
    }
  };
}

function useImage(src?: string, target?: Element | null, retry = 0): { url?: string; failed: boolean } {
  // An outcome belongs to one attempt at one picture. It is never cleared: the
  // placeholder leaves the page when a picture fails, and clearing the failure
  // then brought it back and asked again, without end.
  const attempt = `${retry}:${src ?? ""}`;
  const [result, setResult] = useState<{ attempt: string; url?: string; failed: boolean }>(() => ({
    attempt,
    url: src ? cache.get(src)?.url : undefined,
    failed: false,
  }));

  useEffect(() => {
    if (!src) return;

    const hit = remembered(src);
    if (hit) {
      setResult({ attempt, url: hit, failed: false });
      return;
    }
    if (!target) return;

    let live = true;
    const stopObserving = observePoster(target, () => {
      requestImage(src)
        .then((url) => {
          if (live) setResult({ attempt, url, failed: false });
        })
        .catch(() => {
          if (live) setResult({ attempt, failed: true });
        });
    });

    return () => {
      live = false;
      stopObserving();
    };
  }, [src, target, attempt]);

  if (!src) return { failed: true };
  return result.attempt === attempt ? result : { failed: false };
}

/** Hosts whose images can be shown directly, without the Rust referer proxy. */
const directImageHost = /^https:\/\/media\.kitsu\.(app|io)\//;

export function Img({
  src,
  alt = "",
  className,
  fallbackSrc,
}: {
  src?: string;
  alt?: string;
  className?: string;
  /** A second cover (from Kitsu) shown when `src` is missing or fails to load. */
  fallbackSrc?: string | null;
}) {
  const [fallbackFailed, setFallbackFailed] = useState(false);
  const [target, setTarget] = useState<HTMLSpanElement | null>(null);
  const [decodeRetry, setDecodeRetry] = useState(0);
  const [decodeFailed, setDecodeFailed] = useState(false);
  const { url, failed } = useImage(src, target, decodeRetry);
  // The poster fades in once its bytes are decoded instead of popping in.
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);

  useEffect(() => {
    setDecodeRetry(0);
    setDecodeFailed(false);
  }, [src]);
  useEffect(() => setFallbackFailed(false), [fallbackSrc]);

  const handleImageError = () => {
    if (src && decodeRetry < 1) {
      forget(src);
      setDecodeRetry((current) => current + 1);
      return;
    }
    setDecodeFailed(true);
  };

  if (!src || failed || decodeFailed) {
    if (fallbackSrc && directImageHost.test(fallbackSrc) && !fallbackFailed) {
      return (
        <img
          className={className}
          src={fallbackSrc}
          alt={alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFallbackFailed(true)}
        />
      );
    }
    return (
      <span className={`image-fallback${className ? ` ${className}` : ""}`} aria-hidden="true">
        <span className="image-fallback-mark">K</span>
        <span className="image-fallback-label">KUROGANE</span>
      </span>
    );
  }

  if (!url) {
    return (
      <span
        ref={setTarget}
        className={`image-placeholder${className ? ` ${className}` : ""}`}
        aria-hidden="true"
      />
    );
  }

  const fadeClass = `img-fade${loadedUrl === url ? " is-loaded" : ""}`;
  return (
    <img
      className={className ? `${className} ${fadeClass}` : fadeClass}
      src={url}
      alt={alt}
      loading="lazy"
      decoding="async"
      onLoad={() => setLoadedUrl(url)}
      onError={handleImageError}
    />
  );
}
