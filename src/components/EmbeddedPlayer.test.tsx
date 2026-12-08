import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { EmbeddedPlayer } from "./EmbeddedPlayer";

const target = {
  type: "embed" as const,
  provider: "topcinema",
  url: "https://topcinema.media/embed/film/1",
};
const episodeUrl = "https://anime3rb.com/episode/example/1";

function renderPlayer(
  props: Partial<ComponentProps<typeof EmbeddedPlayer>> = {},
) {
  return render(
    <EmbeddedPlayer
      target={target}
      title="Example, episode 1"
      episodeUrl={episodeUrl}
      {...props}
    />,
  );
}

describe("EmbeddedPlayer", () => {
  it("renders an iframe with a restrictive sandbox and explicit referrer policy", () => {
    renderPlayer();
    const frame = screen.getByTitle("Example, episode 1") as HTMLIFrameElement;
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-forms allow-presentation");
    expect(frame.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(frame.getAttribute("allow")).toContain("encrypted-media");
    expect(frame.getAttribute("allow")).not.toContain("picture-in-picture");
    expect(frame.src).toBe(target.url);
  });

  it.each(["vidfast", "cinesrc"] as const)(
    "leaves %s unsandboxed because it refuses sandboxed frames",
    (provider) => {
      const url = provider === "vidfast" ? "https://vidfast.vc/movie/1" : "https://cinesrc.st/embed/movie/1";
      renderPlayer({ target: { type: "embed", provider, url } });
      const frame = screen.getByTitle("Example, episode 1") as HTMLIFrameElement;
      expect(frame.getAttribute("sandbox")).toBeNull();
    },
  );

  it("clearly rejects a host that is not on the allowlist", () => {
    renderPlayer({
      target: { ...target, url: "https://topcinema.media.attacker.example/embed/1" },
      title: "Untrusted source",
    });
    expect(screen.getByRole("alert").textContent).toContain("host is not allowed");
    expect(screen.queryByTitle("Untrusted source")).toBeNull();
  });

  it("subscribes to Player.js progress and errors from the active sandboxed iframe", () => {
    const onProgress = vi.fn();
    renderPlayer({ title: "Progress source", onProgress });
    const frame = screen.getByTitle("Progress source") as HTMLIFrameElement;
    const source = frame.contentWindow;
    if (!source) throw new Error("The iframe window is unavailable in this test.");
    const postMessage = vi.fn();
    Object.defineProperty(source, "postMessage", { configurable: true, value: postMessage });

    act(() => {
      window.dispatchEvent(new MessageEvent("message", {
        origin: "null",
        source,
        data: { context: "player.js", event: "ready" },
      }));
    });
    expect(postMessage.mock.calls.map(([payload]) => JSON.parse(String(payload)))).toEqual([
      {
        context: "player.js",
        version: "0.0.11",
        method: "addEventListener",
        value: "timeupdate",
        listener: "anime3rb-progress",
      },
      {
        context: "player.js",
        version: "0.0.11",
        method: "addEventListener",
        value: "error",
        listener: "anime3rb-progress",
      },
      {
        context: "player.js",
        version: "0.0.11",
        method: "addEventListener",
        value: "play",
        listener: "anime3rb-playback",
      },
      {
        context: "player.js",
        version: "0.0.11",
        method: "addEventListener",
        value: "pause",
        listener: "anime3rb-playback",
      },
      {
        context: "player.js",
        version: "0.0.11",
        method: "addEventListener",
        value: "ended",
        listener: "anime3rb-playback",
      },
    ]);

    act(() => {
      window.dispatchEvent(new MessageEvent("message", {
        origin: "null",
        source,
        data: {
          context: "player.js",
          event: "timeupdate",
          listener: "anime3rb-progress",
          value: { seconds: 12, duration: 100 },
        },
      }));
    });
    expect(onProgress).toHaveBeenCalledWith(12, 100);

    act(() => {
      window.dispatchEvent(new MessageEvent("message", {
        origin: "https://topcinema.media",
        source,
        data: {
          context: "player.js",
          event: "timeupdate",
          listener: "anime3rb-progress",
          value: { seconds: 50, duration: 100 },
        },
      }));
      window.dispatchEvent(new MessageEvent("message", {
        origin: "null",
        source: window,
        data: {
          context: "player.js",
          event: "timeupdate",
          listener: "anime3rb-progress",
          value: { seconds: 60, duration: 100 },
        },
      }));
    });
    expect(onProgress).toHaveBeenCalledTimes(1);
  });

  it("reports play, pause and ended states from the embedded Player.js", () => {
    const onPlaybackStateChange = vi.fn();
    renderPlayer({ title: "State source", onPlaybackStateChange });
    const frame = screen.getByTitle("State source") as HTMLIFrameElement;
    const source = frame.contentWindow;
    if (!source) throw new Error("The iframe window is unavailable in this test.");

    const dispatch = (event: string) => act(() => {
      window.dispatchEvent(new MessageEvent("message", {
        origin: "null",
        source,
        data: { context: "player.js", event },
      }));
    });
    dispatch("play");
    dispatch("pause");
    dispatch("ended");

    expect(onPlaybackStateChange.mock.calls).toEqual([["playing"], ["paused"], ["ended"]]);
  });

  it("reports the last known position for its own episode on teardown", () => {
    const onProgress = vi.fn();
    const view = renderPlayer({ title: "Failure source", onProgress });
    const frame = screen.getByTitle("Failure source") as HTMLIFrameElement;

    act(() => {
      window.dispatchEvent(new MessageEvent("message", {
        origin: "null",
        source: frame.contentWindow,
        data: {
          context: "player.js",
          event: "timeupdate",
          listener: "anime3rb-progress",
          value: { seconds: 25, duration: 100 },
        },
      }));
    });

    view.unmount();
    expect(onProgress).toHaveBeenLastCalledWith(25, 100, true, episodeUrl);
  });

  it("flushes the last known position when the document becomes hidden", () => {
    const onProgress = vi.fn();
    renderPlayer({ title: "Hidden source", onProgress });
    const frame = screen.getByTitle("Hidden source") as HTMLIFrameElement;

    act(() => {
      window.dispatchEvent(new MessageEvent("message", {
        origin: "null",
        source: frame.contentWindow,
        data: {
          context: "player.js",
          event: "timeupdate",
          listener: "anime3rb-progress",
          value: { seconds: 30, duration: 100 },
        },
      }));
    });

    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    delete (document as { hidden?: unknown }).hidden;

    expect(onProgress).toHaveBeenLastCalledWith(30, 100, true, episodeUrl);
  });

  it("displays a clear error when an embed reports a playback failure", () => {
    renderPlayer({ title: "Broken source" });
    const frame = screen.getByTitle("Broken source") as HTMLIFrameElement;
    act(() => {
      window.dispatchEvent(new MessageEvent("message", {
        origin: "null",
        source: frame.contentWindow,
        data: {
          context: "player.js",
          event: "error",
          value: { code: 1, msg: "Playback is not supported" },
        },
      }));
    });
    expect(screen.getByRole("alert").textContent).toContain("could not be loaded");
  });

  it("shows a retry after an embed load timeout and remounts the frame", () => {
    vi.useFakeTimers();
    try {
      renderPlayer({ title: "Slow source" });
      act(() => vi.advanceTimersByTime(20_000));
      expect(screen.getByRole("alert").textContent).toContain("could not be loaded");
      expect(screen.queryByTitle("Slow source")).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(screen.getByTitle("Slow source")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
