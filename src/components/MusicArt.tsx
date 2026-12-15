import { useEffect, useState } from "react";
import { musicArtUrl } from "../lib/music-library";
import { Icon, type IconName } from "./Icon";

/* Cover art goes through Rust (the hosts vary and the CSP stays strict). */

const CACHE_LIMIT = 240;
const cache = new Map<string, string>();
const pending = new Map<string, Promise<string>>();

function remember(src: string, url: string) {
  cache.set(src, url);
  if (cache.size <= CACHE_LIMIT) return;
  const oldest = cache.keys().next().value;
  if (oldest !== undefined) {
    URL.revokeObjectURL(cache.get(oldest)!);
    cache.delete(oldest);
  }
}

export function loadMusicArt(src: string): Promise<string> {
  const cached = cache.get(src);
  if (cached) {
    // Most recently used goes to the end.
    cache.delete(src);
    cache.set(src, cached);
    return Promise.resolve(cached);
  }
  let request = pending.get(src);
  if (!request) {
    request = musicArtUrl(src)
      .then((url) => {
        remember(src, url);
        return url;
      })
      .finally(() => pending.delete(src));
    pending.set(src, request);
  }
  return request;
}

export function useMusicArt(src: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(() => (src ? cache.get(src) ?? null : null));
  useEffect(() => {
    if (!src) {
      setUrl(null);
      return;
    }
    let current = true;
    setUrl(cache.get(src) ?? null);
    loadMusicArt(src).then(
      (value) => { if (current) setUrl(value); },
      () => { if (current) setUrl(null); },
    );
    return () => {
      current = false;
    };
  }, [src]);
  return url;
}

/** YouTube's 4:3 thumbnails hold a 16:9 picture between black bars. */
export const isLetterboxed = (src?: string | null) =>
  !!src && /^https:\/\/i\d?\.ytimg\.com\/vi(?:_webp)?\/[^/]+\/(?:hq|sd)default\.(?:jpg|webp)$/.test(src);

export default function MusicArt({
  src,
  icon = "music",
  className = "",
  round = false,
}: {
  src?: string | null;
  icon?: IconName;
  className?: string;
  round?: boolean;
}) {
  const url = useMusicArt(src);
  return (
    <span className={`music-art${round ? " is-round" : ""}${url ? " is-loaded" : ""}${isLetterboxed(src) ? " is-letterboxed" : ""} ${className}`.trim()} aria-hidden="true">
      {url ? <img src={url} alt="" draggable={false} /> : <Icon name={icon} size={22} />}
    </span>
  );
}

/** Two colours from the artwork for the Now Playing background. */
export function useArtworkPalette(url: string | null): [string, string, string] | null {
  const [palette, setPalette] = useState<[string, string, string] | null>(null);
  useEffect(() => {
    if (!url) {
      setPalette(null);
      return;
    }
    let current = true;
    const image = new Image();
    image.onload = () => {
      if (!current) return;
      try {
        const size = 24;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return;
        context.drawImage(image, 0, 0, size, size);
        const { data } = context.getImageData(0, 0, size, size);
        const region = (x0: number, y0: number, x1: number, y1: number) => {
          let r = 0, g = 0, b = 0, n = 0;
          for (let y = y0; y < y1; y += 1) {
            for (let x = x0; x < x1; x += 1) {
              const i = (y * size + x) * 4;
              r += data[i]; g += data[i + 1]; b += data[i + 2]; n += 1;
            }
          }
          // Darkened a little so white text stays readable on top.
          const k = 0.72 / Math.max(n, 1);
          return `rgb(${Math.round(r * k)}, ${Math.round(g * k)}, ${Math.round(b * k)})`;
        };
        const half = size / 2;
        setPalette([region(0, 0, half, half), region(half, half, size, size), region(half, 0, size, half)]);
      } catch {
        setPalette(null);
      }
    };
    image.src = url;
    return () => {
      current = false;
    };
  }, [url]);
  return palette;
}
