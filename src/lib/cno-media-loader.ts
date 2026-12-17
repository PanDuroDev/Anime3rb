import { invoke } from "@tauri-apps/api/core";
import type {
  FragmentLoaderContext,
  HlsConfig,
  Loader,
  LoaderCallbacks,
  LoaderConfiguration,
  LoaderContext,
  LoaderStats,
  PlaylistLoaderContext,
} from "hls.js";
import { errorText } from "./text.ts";

const CNO_MEDIA_HOSTS = ["cno.to", "lumenbox.top"] as const;

/** CNo's CDN rejects the webview Origin header, so these requests go through Rust. */
export function needsCnoMediaProxy(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
    return CNO_MEDIA_HOSTS.some(base => host === base || host.endsWith(`.${base}`));
  } catch {
    return false;
  }
}

function emptyStats(): LoaderStats {
  return {
    aborted: false,
    loaded: 0,
    retry: 0,
    total: 0,
    chunkCount: 0,
    bwEstimate: 0,
    loading: { start: 0, first: 0, end: 0 },
    parsing: { start: 0, end: 0 },
    buffering: { start: 0, first: 0, end: 0 },
  };
}

function isBinaryContext(context: LoaderContext): boolean {
  return context.responseType === "arraybuffer" || context.type === "key" || context.type === "media-fragment";
}

class CnoMediaLoader<T extends LoaderContext = LoaderContext> implements Loader<T> {
  context: T | null = null;
  stats = emptyStats();
  protected binary: boolean | null = null;
  /** The Rust command that fetches each playlist, key and segment. */
  protected command = "cno_media";
  private controller: AbortController | null = null;

  constructor(_config?: HlsConfig) {}

  destroy() {
    this.abort();
    this.context = null;
  }

  abort() {
    this.controller?.abort();
    this.controller = null;
  }

  getCacheAge() {
    return null;
  }

  getResponseHeader() {
    return null;
  }

  load(context: T, _config: LoaderConfiguration, callbacks: LoaderCallbacks<T>) {
    this.context = context;
    this.stats = emptyStats();
    const controller = new AbortController();
    this.controller = controller;
    const start = Date.now();
    this.stats.loading.start = start;

    const range =
      context.rangeEnd
        ? `bytes=${context.rangeStart ?? 0}-${context.rangeEnd - 1}`
        : null;

    invoke<ArrayBuffer>(this.command, { url: context.url, range })
      .then(buffer => {
        if (controller.signal.aborted) {
          callbacks.onAbort?.(this.stats, context, null);
          return;
        }
        const bytes = new Uint8Array(buffer);
        const binary = this.binary ?? isBinaryContext(context);
        const data = binary ? buffer : new TextDecoder().decode(bytes);
        const end = Date.now();
        this.stats.loaded = bytes.byteLength;
        this.stats.total = bytes.byteLength;
        this.stats.chunkCount = 1;
        this.stats.loading.first = end;
        this.stats.loading.end = end;
        this.stats.bwEstimate = (bytes.byteLength * 8000) / Math.max(1, end - start);
        callbacks.onProgress?.(this.stats, context, data, null);
        callbacks.onSuccess({ url: context.url, data }, this.stats, context, null);
      })
      .catch(error => {
        if (controller.signal.aborted) {
          callbacks.onAbort?.(this.stats, context, null);
          return;
        }
        const text = errorText(error);
        callbacks.onError({ code: 0, text }, context, null, this.stats);
      })
      .finally(() => {
        if (this.controller === controller) this.controller = null;
      });
  }
}

export class CnoPlaylistLoader extends CnoMediaLoader<PlaylistLoaderContext> {
  protected binary = false;
}
export class CnoFragmentLoader extends CnoMediaLoader<FragmentLoaderContext> {
  protected binary = true;
}
export { CnoMediaLoader };

/**
 * HLS pulled out of a third-party embed page (TopCinema servers). Rust adds
 * the embed host Referer that the webview cannot send, and only fetches hosts
 * its embed resolver granted.
 */
export class StreamMediaLoader<T extends LoaderContext = LoaderContext> extends CnoMediaLoader<T> {
  protected command = "stream_media";
}
export class StreamPlaylistLoader extends StreamMediaLoader<PlaylistLoaderContext> {
  protected binary = false;
}
export class StreamFragmentLoader extends StreamMediaLoader<FragmentLoaderContext> {
  protected binary = true;
}

const KEPT_STREAM_ORIGIN = "https://episode.invalid/";

/** A downloaded stream, read from the device by the Rust `episode_stream` command. */
export const keptStreamUrl = (file: string) => `${KEPT_STREAM_ORIGIN}${file}/index.m3u8`;
export const isKeptStream = (url: string) => url.startsWith(KEPT_STREAM_ORIGIN);

export class KeptMediaLoader<T extends LoaderContext = LoaderContext> extends CnoMediaLoader<T> {
  protected command = "episode_stream";
}
export class KeptPlaylistLoader extends KeptMediaLoader<PlaylistLoaderContext> {
  protected binary = false;
}
export class KeptFragmentLoader extends KeptMediaLoader<FragmentLoaderContext> {
  protected binary = true;
}
