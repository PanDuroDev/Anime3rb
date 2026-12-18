import { openUrl } from "@tauri-apps/plugin-opener";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EmbeddedPlayer } from "./EmbeddedPlayer";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));

const ORIGIN = "https://www.youtube-nocookie.com";
const episodeUrl = "https://www.youtube.com/watch?v=cZeO_M8GL9A&list=PLg-BQoKldIxZpNKUPWnuVUcfpcNuZRK49";

function start(props: Partial<ComponentProps<typeof EmbeddedPlayer>> = {}) {
  const all = {
    target: { type: "embed" as const, provider: "youtube", url: `${ORIGIN}/embed/cZeO_M8GL9A` },
    title: "Hercai, episode 1",
    episodeUrl,
    ...props,
  };
  const view = render(<EmbeddedPlayer {...all} />);
  const frame = screen.getByTitle("Hercai, episode 1") as HTMLIFrameElement;
  const source = frame.contentWindow!;
  const postMessage = vi.fn();
  Object.defineProperty(source, "postMessage", { configurable: true, value: postMessage });
  const say = (data: unknown, origin = ORIGIN) => act(() => {
    window.dispatchEvent(new MessageEvent("message", { origin, source, data: JSON.stringify(data) }));
  });
  const commands = () => postMessage.mock.calls.map(([payload]) => JSON.parse(String(payload))).filter((sent) => sent.event === "command");
  return { ...view, frame, say, commands, again: (more: typeof props) => view.rerender(<EmbeddedPlayer {...all} {...more} />) };
}

beforeEach(() => vi.mocked(openUrl).mockClear());

describe("YouTube's player", () => {
  it("opens where the episode was left and says which app it is in", () => {
    const { frame } = start({ startAt: 61.7 });
    const url = new URL(frame.src);
    expect(url.origin + url.pathname).toBe(`${ORIGIN}/embed/cZeO_M8GL9A`);
    expect(url.searchParams.get("start")).toBe("61");
    expect(url.searchParams.get("enablejsapi")).toBe("1");
    expect(url.searchParams.get("origin")).toBe(window.location.origin);
    expect(frame.getAttribute("referrerpolicy")).toBe("strict-origin-when-cross-origin");
    expect(frame.getAttribute("sandbox")).toBeNull();
  });

  it("reports progress, and the end once", () => {
    const onProgress = vi.fn();
    const onPlaybackStateChange = vi.fn();
    const { say, frame, again } = start({ startAt: 100, onProgress, onPlaybackStateChange });
    const src = frame.src;
    say({ event: "initialDelivery", info: { duration: 2600, currentTime: 0, playerState: -1 } });
    expect(onProgress).not.toHaveBeenCalled();
    say({ event: "onStateChange", info: 1 });
    say({ event: "infoDelivery", info: { currentTime: 101.5, playerState: 1 } });
    expect(onProgress).toHaveBeenLastCalledWith(101.5, 2600);
    // Saving moves the resume point; the player must not start over for it.
    again({ startAt: 101.5 });
    expect((screen.getByTitle("Hercai, episode 1") as HTMLIFrameElement).src).toBe(src);
    say({ event: "onStateChange", info: 0 });
    say({ event: "infoDelivery", info: { playerState: 0 } });
    expect(onPlaybackStateChange.mock.calls).toEqual([["playing"], ["ended"]]);
    expect(onProgress).toHaveBeenLastCalledWith(101.5, 2600, true, episodeUrl);
  });

  it("ignores messages from anywhere else", () => {
    const onPlaybackStateChange = vi.fn();
    const { say } = start({ onPlaybackStateChange });
    say({ event: "onStateChange", info: 0 }, "https://www.youtube.com.evil.test");
    expect(onPlaybackStateChange).not.toHaveBeenCalled();
  });

  it("offers YouTube's own site for an episode that only plays there", async () => {
    const { say } = start();
    say({ event: "onError", info: 150 });
    expect(screen.getByRole("alert").textContent).toContain("only allows it on YouTube's own site");
    await userEvent.setup().click(screen.getByRole("button", { name: "Open on YouTube" }));
    expect(openUrl).toHaveBeenCalledWith(episodeUrl);
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByTitle("Hercai, episode 1")).toBeTruthy();
  });

  it("reports a failure so the app can move on, and offers another server", async () => {
    const onFailed = vi.fn();
    const onChooseServer = vi.fn();
    const { say } = start({ onFailed, onChooseServer });
    say({ event: "onError", info: 100 });
    expect(onFailed).toHaveBeenCalledTimes(1);
    await userEvent.setup().click(screen.getByRole("button", { name: "Try another server" }));
    expect(onChooseServer).toHaveBeenCalledTimes(1);
  });

  it("is lowered by Sleep mode, and left alone once the user sets it", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    const onVolumeSet = vi.fn();
    const sleep = { active: true, fading: true, cap: 0.2, startCap: 0.4 };
    const { say, commands, again } = start({ sleep, onVolumeSet });
    say({ event: "initialDelivery", info: { volume: 80 } });
    expect(commands()).toEqual([expect.objectContaining({ func: "setVolume", args: [20] })]);
    say({ event: "infoDelivery", info: { volume: 80 } }); // a report from before it was set
    expect(onVolumeSet).not.toHaveBeenCalled();
    say({ event: "infoDelivery", info: { volume: 20 } });
    again({ sleep: { ...sleep, cap: 0.1 }, onVolumeSet });
    expect(commands().slice(-1)[0]).toMatchObject({ args: [10] });
    now.mockReturnValue(5000);
    say({ event: "infoDelivery", info: { volume: 60 } });
    expect(onVolumeSet).toHaveBeenCalledOnce();
    now.mockRestore();
  });
});
