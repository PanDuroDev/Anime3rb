import { afterEach, describe, expect, it, vi } from "vitest";
import { closeYouTube, loadYouTube, pauseYouTube, YOUTUBE_EMBED_ORIGIN } from "./youtube-player";

const handlers = () => ({ onReady: vi.fn(), onState: vi.fn(), onTime: vi.fn(), onError: vi.fn() });

afterEach(() => closeYouTube());

describe("YouTube's embedded player", () => {
  it("embeds the official privacy-enhanced player for a valid video only", () => {
    const events = handlers();
    loadYouTube("dQw4w9WgXcQ", events, { volume: 0.5, muted: false });
    const frame = document.querySelector<HTMLIFrameElement>(".youtube-frame");
    expect(frame?.src.startsWith(`${YOUTUBE_EMBED_ORIGIN}/embed/dQw4w9WgXcQ?`)).toBe(true);
    expect(frame?.src).toContain("enablejsapi=1");
    expect(document.querySelector<HTMLElement>(".youtube-layer")?.hidden).toBe(false);

    closeYouTube();
    const bad = handlers();
    loadYouTube("../evil", bad, { volume: 1, muted: false });
    expect(bad.onError).toHaveBeenCalled();
    expect(document.querySelector(".youtube-frame")).toBeNull();
  });

  it("listens only to the player's own messages", () => {
    const events = handlers();
    loadYouTube("dQw4w9WgXcQ", events, { volume: 0.5, muted: false });
    const frame = document.querySelector<HTMLIFrameElement>(".youtube-frame")!;
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    pauseYouTube();
    // Commands wait until the player says it is ready.
    expect(post).not.toHaveBeenCalled();

    window.dispatchEvent(new MessageEvent("message", { origin: "https://evil.example", source: frame.contentWindow, data: '{"event":"onReady"}' }));
    expect(events.onReady).not.toHaveBeenCalled();
    window.dispatchEvent(new MessageEvent("message", { origin: YOUTUBE_EMBED_ORIGIN, source: frame.contentWindow, data: '{"event":"onReady"}' }));
    expect(events.onReady).toHaveBeenCalledOnce();
    expect(post.mock.calls.map(([message]) => JSON.parse(message as string).func)).toEqual(["setVolume", "pauseVideo"]);

    window.dispatchEvent(new MessageEvent("message", {
      origin: YOUTUBE_EMBED_ORIGIN,
      source: frame.contentWindow,
      data: JSON.stringify({ event: "infoDelivery", info: { currentTime: 12.5, duration: 200, playerState: 1 } }),
    }));
    expect(events.onState).toHaveBeenCalledWith(1);
    expect(events.onTime).toHaveBeenCalledWith(12.5, 200);
  });
});
