import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { LoaderContextType, type FragmentLoaderContext, type LoaderConfiguration, type LoaderContext, type PlaylistLoaderContext } from "hls.js";
import {
  CnoFragmentLoader,
  CnoMediaLoader,
  CnoPlaylistLoader,
  StreamFragmentLoader,
  StreamPlaylistLoader,
  needsCnoMediaProxy,
} from "./cno-media-loader";

const CONFIG = {} as LoaderConfiguration;

function bufferOf(value: string) {
  return new TextEncoder().encode(value).buffer;
}

function context(overrides: Partial<LoaderContext>): LoaderContext {
  return {
    url: "https://v.lumenbox.top/hls/master.m3u8",
    responseType: "",
    type: LoaderContextType.MANIFEST,
    ...overrides,
  };
}

function callbacks() {
  return {
    onSuccess: vi.fn(),
    onError: vi.fn(),
    onTimeout: vi.fn(),
    onProgress: vi.fn(),
  };
}

describe("needsCnoMediaProxy", () => {
  it("matches only CNo hosts and their subdomains", () => {
    expect(needsCnoMediaProxy("https://cno.to/api/s/21/movie/1?v=3")).toBe(true);
    expect(needsCnoMediaProxy("https://v.lumenbox.top/hls/master.m3u8")).toBe(true);
    expect(needsCnoMediaProxy("https://evilcno.to/hls/master.m3u8")).toBe(false);
    expect(needsCnoMediaProxy("https://anime3rb.com/stream.m3u8")).toBe(false);
    expect(needsCnoMediaProxy("not a url")).toBe(false);
  });
});

describe("StreamMediaLoader", () => {
  it("loads resolved embed streams through stream_media", async () => {
    vi.mocked(invoke).mockResolvedValue(bufferOf("#EXTM3U\n"));
    const playlist = callbacks();
    new StreamPlaylistLoader().load(
      context({ url: "https://cdn.example/hls2/master.m3u8" }) as PlaylistLoaderContext,
      CONFIG,
      playlist,
    );
    await vi.waitFor(() => expect(playlist.onSuccess).toHaveBeenCalled());
    expect(invoke).toHaveBeenLastCalledWith("stream_media", { url: "https://cdn.example/hls2/master.m3u8", range: null });
    expect(playlist.onSuccess.mock.calls[0][0].data).toBe("#EXTM3U\n");

    const segment = bufferOf("seg");
    vi.mocked(invoke).mockResolvedValue(segment);
    const fragment = callbacks();
    new StreamFragmentLoader().load(
      context({ url: "https://cdn.example/seg-1.ts", type: undefined, responseType: "arraybuffer" }) as unknown as FragmentLoaderContext,
      CONFIG,
      fragment,
    );
    await vi.waitFor(() => expect(fragment.onSuccess).toHaveBeenCalled());
    expect(invoke).toHaveBeenLastCalledWith("stream_media", { url: "https://cdn.example/seg-1.ts", range: null });
    expect(fragment.onSuccess.mock.calls[0][0].data).toBe(segment);
  });
});

describe("CnoMediaLoader", () => {
  it("decodes playlist responses as text", async () => {
    vi.mocked(invoke).mockResolvedValue(bufferOf("#EXTM3U\n"));
    const handlers = callbacks();
    const loader = new CnoMediaLoader();

    loader.load(context({ type: LoaderContextType.MANIFEST }), CONFIG, handlers);
    await vi.waitFor(() => expect(handlers.onSuccess).toHaveBeenCalled());

    expect(invoke).toHaveBeenCalledWith("cno_media", {
      url: "https://v.lumenbox.top/hls/master.m3u8",
      range: null,
    });
    expect(handlers.onSuccess.mock.calls[0][0].data).toBe("#EXTM3U\n");
    expect(handlers.onError).not.toHaveBeenCalled();
  });

  it("returns fragment bytes and forwards byte ranges", async () => {
    const fragment = new Uint8Array([1, 2, 3]).buffer;
    vi.mocked(invoke).mockResolvedValue(fragment);
    const handlers = callbacks();
    const loader = new CnoFragmentLoader();

    loader.load(
      context({
        type: LoaderContextType.MEDIA_FRAGMENT,
        responseType: "",
        rangeStart: 0,
        rangeEnd: 1024,
      }) as FragmentLoaderContext,
      CONFIG,
      handlers,
    );
    await vi.waitFor(() => expect(handlers.onSuccess).toHaveBeenCalled());

    expect(invoke).toHaveBeenCalledWith("cno_media", {
      url: "https://v.lumenbox.top/hls/master.m3u8",
      range: "bytes=0-1023",
    });
    expect(handlers.onSuccess.mock.calls[0][0].data).toBe(fragment);
  });

  it("omits the range when hls.js only marks a zero offset", async () => {
    vi.mocked(invoke).mockResolvedValue(new ArrayBuffer(8));
    const handlers = callbacks();
    new CnoFragmentLoader().load(
      context({ type: LoaderContextType.MEDIA_FRAGMENT, rangeStart: 0, rangeEnd: 0 }) as FragmentLoaderContext,
      CONFIG,
      handlers,
    );
    await vi.waitFor(() => expect(handlers.onSuccess).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledWith("cno_media", {
      url: "https://v.lumenbox.top/hls/master.m3u8",
      range: null,
    });
  });

  it("always decodes playlist class responses as text", async () => {
    vi.mocked(invoke).mockResolvedValue(bufferOf("#EXTM3U\n"));
    const handlers = callbacks();
    const loader = new CnoPlaylistLoader();

    loader.load(context({ responseType: "arraybuffer" }) as PlaylistLoaderContext, CONFIG, handlers);
    await vi.waitFor(() => expect(handlers.onSuccess).toHaveBeenCalled());
    expect(handlers.onSuccess.mock.calls[0][0].data).toBe("#EXTM3U\n");
  });

  it("reports proxy failures through onError", async () => {
    vi.mocked(invoke).mockRejectedValue("CNo media request failed with HTTP 403");
    const handlers = callbacks();
    const loader = new CnoMediaLoader();

    loader.load(context({}), CONFIG, handlers);
    await vi.waitFor(() => expect(handlers.onError).toHaveBeenCalled());

    expect(handlers.onError.mock.calls[0][0]).toEqual({
      code: 0,
      text: "CNo media request failed with HTTP 403",
    });
    expect(handlers.onSuccess).not.toHaveBeenCalled();
  });
});
