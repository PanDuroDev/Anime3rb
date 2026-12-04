import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EmbeddedPlayer } from "./EmbeddedPlayer";

const target = {
  type: "embed" as const,
  provider: "topcinema",
  url: "https://topcinema.media/embed/film/1",
};

describe("EmbeddedPlayer", () => {
  it("renders an iframe with a restrictive sandbox and explicit referrer policy", () => {
    render(<EmbeddedPlayer target={target} title="Example, episode 1" />);
    const frame = screen.getByTitle("Example, episode 1") as HTMLIFrameElement;
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-forms allow-presentation");
    expect(frame.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(frame.getAttribute("allow")).toContain("encrypted-media");
    expect(frame.src).toBe(target.url);
  });

  it("clearly rejects a host that is not on the allowlist", () => {
    render(<EmbeddedPlayer
      target={{ ...target, url: "https://topcinema.media.attacker.example/embed/1" }}
      title="Untrusted source"
    />);
    expect(screen.getByRole("alert").textContent).toContain("host is not allowed");
    expect(screen.queryByTitle("Untrusted source")).toBeNull();
  });

  it("subscribes to Player.js progress only from the active sandboxed iframe", () => {
    const onProgress = vi.fn();
    render(<EmbeddedPlayer target={target} title="Progress source" onProgress={onProgress} />);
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
    expect(postMessage).toHaveBeenCalledWith({
      context: "player.js",
      version: "0.0.11",
      method: "addEventListener",
      value: "timeupdate",
      listener: "anime3rb-progress",
    }, "*");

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

  it("reports the last known position on teardown and shows an iframe failure state", () => {
    const onProgress = vi.fn();
    const view = render(<EmbeddedPlayer target={target} title="Failure source" onProgress={onProgress} />);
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
    expect(onProgress).toHaveBeenLastCalledWith(25, 100, true);
  });

  it("displays a clear error when an embed reports a playback failure", () => {
    render(<EmbeddedPlayer target={target} title="Broken source" />);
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
});
