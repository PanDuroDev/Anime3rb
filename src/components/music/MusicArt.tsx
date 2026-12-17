import { useEffect, useState } from "react";
import { musicArtUrl } from "../../lib/music-library";
import { Icon, type IconName } from "../../ui/Icon";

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

const SAMPLE = 24;

/** Reads a small copy of the artwork's pixels; keeps the last answer until the next cover is read. */
function useArtworkPixels<T>(url: string | null, read: (data: Uint8ClampedArray) => T): T | null {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    if (!url) {
      setValue(null);
      return;
    }
    let current = true;
    const image = new Image();
    image.onload = () => {
      if (!current) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = SAMPLE;
        canvas.height = SAMPLE;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return;
        context.drawImage(image, 0, 0, SAMPLE, SAMPLE);
        setValue(read(context.getImageData(0, 0, SAMPLE, SAMPLE).data));
      } catch {
        setValue(null);
      }
    };
    image.src = url;
    return () => {
      current = false;
    };
  }, [url, read]);
  return value;
}

function readPalette(data: Uint8ClampedArray): [string, string, string] {
  const region = (x0: number, y0: number, x1: number, y1: number) => {
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const i = (y * SAMPLE + x) * 4;
        r += data[i]; g += data[i + 1]; b += data[i + 2]; n += 1;
      }
    }
    // Darkened a little so white text stays readable on top.
    const k = 0.72 / Math.max(n, 1);
    return `rgb(${Math.round(r * k)}, ${Math.round(g * k)}, ${Math.round(b * k)})`;
  };
  const half = SAMPLE / 2;
  return [region(0, 0, half, half), region(half, half, SAMPLE, SAMPLE), region(half, 0, SAMPLE, half)];
}

/** Three colours from the artwork for the Now Playing background. */
export const useArtworkPalette = (url: string | null) => useArtworkPixels(url, readPalette);

const HUES = 24;

/**
 * The cover's strongest colour, made light enough to read on black.
 * A grey cover gives a near-white.
 */
export function readAccent(data: Uint8ClampedArray): string {
  const weight = new Array<number>(HUES).fill(0);
  const saturation = new Array<number>(HUES).fill(0);
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
    const max = Math.max(r, g, b);
    const chroma = max - Math.min(r, g, b);
    if (chroma < 0.08) continue;
    const sector = max === r ? ((g - b) / chroma + 6) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
    const bin = Math.floor((sector / 6) * HUES) % HUES;
    // Cubed, so a small vivid area beats a large dull one.
    const pull = chroma ** 3;
    weight[bin] += pull;
    saturation[bin] += pull * (chroma / max);
  }
  // Neighbouring hues count half, so a colour on a boundary isn't split and
  // the hue that holds the colour still wins over the ones beside it.
  const around = (bin: number) => weight[bin] + (weight[(bin + HUES - 1) % HUES] + weight[(bin + 1) % HUES]) / 2;
  let best = 0;
  for (let bin = 1; bin < HUES; bin += 1) if (around(bin) > around(best)) best = bin;
  if (around(best) < (data.length / 4) * 0.001) return "hsl(240 6% 92%)";
  const strength = saturation[best] / Math.max(weight[best], 1e-6);
  return `hsl(${Math.round(((best + 0.5) / HUES) * 360)} ${Math.round(Math.min(96, Math.max(55, strength * 100)))}% 66%)`;
}

export const useArtworkAccent = (url: string | null) => useArtworkPixels(url, readAccent);
