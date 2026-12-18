import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DailymotionPage } from "./DailymotionPage";

const { calls, channels } = vi.hoisted(() => ({
  calls: [] as [string, Record<string, unknown>?][],
  channels: [] as { onmessage?: (value: unknown) => void }[],
}));

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage?: (value: unknown) => void;
    constructor() { channels.push(this); }
  },
  invoke: vi.fn(async (name: string, args?: Record<string, unknown>) => { calls.push([name, args]); }),
}));

const FIRST = "https://www.dailymotion.com/video/x8k77uc";
const SECOND = "https://www.dailymotion.com/video/x8k77ud";
const said = (state: object) => act(() => channels[channels.length - 1].onmessage!({ ready: true, duration: 2000, ...state }));
const names = () => calls.map(([name]) => name);

beforeEach(() => {
  vi.useFakeTimers();
  calls.length = channels.length = 0;
});
afterEach(() => {
  cleanup();
  vi.advanceTimersByTime(20_000);
  vi.useRealTimers();
  delete window.Anime3rbAndroid;
  delete window.__kuroganeEpisodePage;
});

it("opens the page where the episode was left and follows it", () => {
  const onProgress = vi.fn();
  const onPlaybackStateChange = vi.fn();
  render(<DailymotionPage url={FIRST} title="Baraj, episode 1" episodeUrl="one" startAt={300} appControls
    onProgress={onProgress} onPlaybackStateChange={onPlaybackStateChange} />);
  expect(calls[0]).toEqual(["episode_page_open", expect.objectContaining({
    url: FIRST, start: 300, wish: { title: "Baraj, episode 1", controls: true, bar: true, next: false, fade: null },
  })]);

  said({ time: 0, ad: true, playing: false });
  said({ time: 0, playing: true });
  expect(onProgress).not.toHaveBeenCalled();
  said({ time: 301, playing: true });
  expect(onProgress).toHaveBeenLastCalledWith(301, 2000);
  said({ time: 2000, ended: true });
  said({ time: 2000, ended: true });
  expect(onPlaybackStateChange.mock.calls.map(([state]) => state)).toEqual(["playing", "ended"]);
});

it("keeps the window for the next episode, and closes it when the player goes", () => {
  const onNext = vi.fn();
  const view = render(<DailymotionPage key="1" url={FIRST} title="1" episodeUrl="one" onNext={onNext} />);
  said({ time: 5, playing: true, next: true });
  said({ time: 5, playing: true, next: true });
  expect(onNext).toHaveBeenCalledTimes(1);

  view.rerender(<DailymotionPage key="2" url={SECOND} title="2" episodeUrl="two" />);
  act(() => { vi.advanceTimersByTime(20_000); });
  expect(names().filter((name) => name === "episode_page_open")).toHaveLength(2);
  expect(names()).not.toContain("episode_page_close");

  view.unmount();
  vi.advanceTimersByTime(2_000);
  expect(names().pop()).toBe("episode_page_close");
});

it("offers the window again after it was closed, from the same place", () => {
  const onProgress = vi.fn();
  render(<DailymotionPage url={FIRST} title="1" episodeUrl="one" onProgress={onProgress} />);
  said({ time: 640, playing: true });
  said({ closed: true });
  expect(onProgress).toHaveBeenLastCalledWith(640, 2000, true, "one");
  fireEvent.click(screen.getByRole("button", { name: "Open it again" }));
  expect(calls[calls.length - 1]).toEqual(["episode_page_open", expect.objectContaining({ start: 640 })]);
});

it("passes on Sleep mode's volume and reads only what it expects", () => {
  const onProgress = vi.fn();
  const sleep = { active: true, fading: true, cap: 0.2, startCap: 0.5 };
  render(<DailymotionPage url={FIRST} title="1" episodeUrl="one" sleep={sleep} onProgress={onProgress} />);
  expect((calls[0][1]!.wish as { fade: number }).fade).toBeCloseTo(0.2);
  act(() => channels[0].onmessage!("text"));
  said({ time: "9", playing: "yes" });
  expect(onProgress).not.toHaveBeenCalled();
});

it("is asked by the phone, which hears null once the player is gone", () => {
  const openEpisodePage = vi.fn();
  window.Anime3rbAndroid = { setPlayerUiState: vi.fn(), setPlayerPlaybackActive: vi.fn(), openEpisodePage };
  const onProgress = vi.fn();
  const view = render(<DailymotionPage url={FIRST} title="1" episodeUrl="one" startAt={90.5} onProgress={onProgress} />);
  expect(openEpisodePage).toHaveBeenCalledTimes(1);
  const turn = (state: unknown) => {
    let answer: unknown;
    act(() => { answer = window.__kuroganeEpisodePage?.turn(state) ?? null; });
    return answer;
  };
  expect(window.__kuroganeEpisodePage!.script).toContain("__kuroganePage");
  expect(turn(null)).toEqual({ url: `${FIRST}?start=90`, wish: expect.objectContaining({ video: "x8k77uc", controls: false }) });
  turn({ ready: true, time: 91, duration: 2000, playing: true });
  expect(onProgress).toHaveBeenLastCalledWith(91, 2000);
  view.unmount();
  vi.advanceTimersByTime(2_000);
  expect(turn(null)).toBeNull();
  expect(names()).toEqual([]);
});
