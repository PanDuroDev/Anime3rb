import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { EmbeddedPlayer } from "./EmbeddedPlayer";

const target = {
  type: "embed" as const,
  provider: "filehost",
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

function frameWindow(title: string) {
  const frame = screen.getByTitle(title) as HTMLIFrameElement;
  const source = frame.contentWindow;
  if (!source) throw new Error("The iframe window is unavailable in this test.");
  const postMessage = vi.fn();
  Object.defineProperty(source, "postMessage", { configurable: true, value: postMessage });
  const send = (data: Record<string, unknown>) => act(() => {
    window.dispatchEvent(new MessageEvent("message", { origin: "null", source, data: { context: "player.js", ...data } }));
  });
  const commands = () => postMessage.mock.calls.map(([payload]) => JSON.parse(String(payload)) as Record<string, unknown>);
  const time = (seconds: number, duration = 1_800) =>
    send({ event: "timeupdate", listener: "anime3rb-progress", value: { seconds, duration } });
  return { frame, send, commands, time };
}

describe("EmbeddedPlayer resume and failure", () => {
  it("seeks to the saved place when the player is ready, and keeps its own start from replacing it", () => {
    const onProgress = vi.fn();
    const view = renderPlayer({ title: "Resume source", startAt: 1_200, onProgress });
    const { send, commands, time } = frameWindow("Resume source");

    send({ event: "ready" });
    expect(commands()).toContainEqual({ context: "player.js", version: "0.0.11", method: "setCurrentTime", value: 1_200 });

    time(0);
    time(5);
    expect(onProgress).not.toHaveBeenCalled();

    time(1_200);
    expect(onProgress).toHaveBeenLastCalledWith(1_200, 1_800);
    time(1_100);
    expect(onProgress).toHaveBeenLastCalledWith(1_100, 1_800);

    view.unmount();
    expect(onProgress).toHaveBeenLastCalledWith(1_100, 1_800, true, episodeUrl);
  });

  it("does not flush the player's own start over the saved place", () => {
    const onProgress = vi.fn();
    const view = renderPlayer({ title: "Early leave", startAt: 1_200, onProgress });
    const { send, time } = frameWindow("Early leave");
    send({ event: "ready" });
    time(3);
    view.unmount();
    expect(onProgress).not.toHaveBeenCalled();
  });

  it("follows a host that ignores the seek once it has had time to obey", () => {
    vi.useFakeTimers();
    try {
      const onProgress = vi.fn();
      renderPlayer({ title: "Stubborn source", startAt: 1_200, onProgress });
      const { send, time } = frameWindow("Stubborn source");
      send({ event: "ready" });
      time(2);
      expect(onProgress).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(10_000));
      time(12);
      expect(onProgress).toHaveBeenLastCalledWith(12, 1_800);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not seek when there is no saved place", () => {
    renderPlayer({ title: "Fresh source" });
    const { send, commands } = frameWindow("Fresh source");
    send({ event: "ready" });
    expect(commands().some((command) => command.method === "setCurrentTime")).toBe(false);
  });

  it("reports a Player.js error so the app can move to the next server, and offers another", () => {
    const onFailed = vi.fn();
    const onChooseServer = vi.fn();
    renderPlayer({ title: "Dead source", onFailed, onChooseServer });
    const { send } = frameWindow("Dead source");
    send({ event: "error", value: { code: 1 } });
    expect(onFailed).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Try another server" }));
    expect(onChooseServer).toHaveBeenCalledTimes(1);
  });

  it("reports a load timeout as a failure", () => {
    vi.useFakeTimers();
    try {
      const onFailed = vi.fn();
      renderPlayer({ title: "Timeout source", onFailed });
      act(() => vi.advanceTimersByTime(20_000));
      expect(onFailed).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("button", { name: "Try another server" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers another server when a loaded page never says it is a player", () => {
    vi.useFakeTimers();
    try {
      const onFailed = vi.fn();
      renderPlayer({ title: "Removed file", onFailed });
      fireEvent.load(screen.getByTitle("Removed file"));
      act(() => vi.advanceTimersByTime(20_000));
      // Not a failure on its own: some players never speak Player.js.
      expect(onFailed).not.toHaveBeenCalled();
      expect(screen.getByTitle("Removed file")).toBeTruthy();
      expect(screen.getByRole("status").textContent).toContain("removed the file");
      fireEvent.click(screen.getByRole("button", { name: "Try another server" }));
      expect(onFailed).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers nothing extra for a page that speaks Player.js", () => {
    vi.useFakeTimers();
    try {
      renderPlayer({ title: "Live file" });
      const { frame, send } = frameWindow("Live file");
      fireEvent.load(frame);
      send({ event: "ready" });
      act(() => vi.advanceTimersByTime(40_000));
      expect(screen.queryByRole("status")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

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

it("lowers an embedded player only after it tells its volume, and leaves a hand-set one alone", () => {
  const onVolumeSet = vi.fn();
  const sleep = { active: true, fading: true, cap: 0.25, startCap: 0.25 };
  const props = { target, title: "Sleep source", episodeUrl, onVolumeSet };
  const view = render(<EmbeddedPlayer {...props} sleep={sleep} />);
  const source = (screen.getByTitle("Sleep source") as HTMLIFrameElement).contentWindow!;
  const postMessage = vi.fn();
  Object.defineProperty(source, "postMessage", { configurable: true, value: postMessage });
  const say = (data: object) => act(() => {
    window.dispatchEvent(new MessageEvent("message", { origin: "null", source, data: { context: "player.js", ...data } }));
  });
  const told = () => postMessage.mock.calls.map(([payload]) => JSON.parse(String(payload)))
    .filter(({ method }) => /Volume/.test(method)).map(({ method, value }) => value ?? method);
  const answer = (value: number) => say({ event: "getVolume", listener: "kurogane-volume", value });

  say({ event: "ready" });
  expect(told()).toEqual(["getVolume"]);
  answer(80);
  expect(told()).toEqual(["getVolume", 25]);
  view.rerender(<EmbeddedPlayer {...props} sleep={{ ...sleep, cap: 0.2 }} />);
  answer(25);
  expect(told()).toEqual(["getVolume", 25, "getVolume", 20]);
  view.rerender(<EmbeddedPlayer {...props} sleep={{ ...sleep, active: false, fading: false }} />);
  answer(20);
  expect(told().slice(-1)[0]).toBe(80);

  view.rerender(<EmbeddedPlayer {...props} sleep={sleep} />);
  answer(80);
  view.rerender(<EmbeddedPlayer {...props} sleep={{ ...sleep, cap: 0.2 }} />);
  answer(60);
  expect(onVolumeSet).toHaveBeenCalledOnce();
  expect(told().slice(-1)[0]).toBe("getVolume");
});
