import { afterEach, beforeEach, expect, it, vi } from "vitest";
import script from "../../src-tauri/src/episode-page.js?raw";

type State = Record<string, unknown>;
type Page = { poll: (wish: State) => State | null };

let state: State;
let heard: Record<string, (state: State) => void>;
const player = {
  getState: async () => state,
  on: (event: string, listen: (state: State) => void) => { heard[event] = listen; },
  setControls: vi.fn(),
  setVolume: vi.fn((level: number) => { state = { ...state, playerVolume: level }; }),
  pause: vi.fn(),
  seek: vi.fn(),
};
const WISH = { video: "x1aaaa", title: "Baraj", controls: true, bar: true, next: true, fade: null, fullscreen: false };

function open(): Page {
  const page = { dailymotion: { getPlayer: async () => player, events: { VIDEO_END: "video_end", AD_START: "ad_start", AD_END: "ad_end", AD_PLAY: "ad_play" } } } as Record<string, unknown>;
  page.top = page;
  new Function("window", "location", script)(page, { hostname: "www.dailymotion.com" });
  return page.__kuroganePage as Page;
}
const polls = async (page: Page, wish: State, times = 3) => {
  let answer: State | null = null;
  for (let count = 0; count < times; count += 1) {
    answer = page.poll(wish);
    await new Promise((done) => setTimeout(done, 0));
  }
  return answer!;
};
const bar = () => document.getElementById("kurogane-controls");

beforeEach(() => {
  heard = {};
  state = { videoId: "x1aaaa", videoTime: 50, videoDuration: 2000, playerIsPlaying: true, playerVolume: 1, adIsPlaying: false, videoQualitiesList: ["1080", "720"] };
  document.body.innerHTML = '<div id="player-wrapper"><iframe></iframe></div>';
  vi.clearAllMocks();
});
afterEach(() => {
  document.documentElement.removeAttribute("data-kurogane");
  document.getElementById("kurogane-style")?.remove();
});

it("starts before the page has a document element", () => {
  const page = { dailymotion: undefined, addEventListener: vi.fn() } as Record<string, unknown>;
  page.top = page;
  const document = { documentElement: null, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };
  new Function("window", "location", "document", "addEventListener", script)(
    page, { hostname: "www.dailymotion.com" }, document, page.addEventListener,
  );
  expect(page.__kuroganePage).toBeDefined();
});

it("leaves Dailymotion's buttons alone unless the app's are asked for", async () => {
  const answer = await polls(open(), { ...WISH, controls: false });
  expect(answer).toMatchObject({ ready: true, time: 50, duration: 2000, playing: true });
  expect(document.documentElement.hasAttribute("data-kurogane")).toBe(true);
  expect(player.setControls).not.toHaveBeenCalled();
  expect(bar()).toBeNull();
});

it("puts the app's buttons up, and Dailymotion's back during an ad", async () => {
  const page = open();
  await polls(page, WISH);
  expect(player.setControls).toHaveBeenLastCalledWith(false);
  expect(bar()!.hidden).toBe(false);
  state = { ...state, adIsPlaying: true };
  expect(await polls(page, WISH)).toMatchObject({ ad: true });
  expect(player.setControls).toHaveBeenLastCalledWith(true);
  expect(bar()!.hidden).toBe(true);
  bar()!.querySelector<HTMLButtonElement>('[title="Next episode"]')!.click();
  expect(await polls(page, WISH)).toMatchObject({ next: true });
});

it("says when the episode ended, and stops what Dailymotion plays next", async () => {
  const page = open();
  await polls(page, WISH);
  state = { ...state, videoTime: 2000 };
  heard.video_end(state);
  expect(await polls(page, WISH)).toMatchObject({ ended: true, next: false });
  state = { ...state, videoId: "x2bbbb", videoTime: 3 };
  expect(await polls(page, WISH)).toMatchObject({ ended: true, ready: false, time: 0 });
  expect(player.pause).toHaveBeenCalled();
  // The next episode is loading: the old page must not end that one too.
  expect(page.poll({ ...WISH, video: "x2bbbb" })).toBeNull();
});

it("gives the volume back after Sleep mode", async () => {
  const page = open();
  await polls(page, WISH);
  await polls(page, { ...WISH, fade: 0.2 });
  expect(state.playerVolume).toBe(0.2);
  const answer = await polls(page, WISH);
  expect(state.playerVolume).toBe(1);
  expect(answer.volumeSet).toBe(false);
});

it("shows the whole page when there is no player to show", async () => {
  document.body.innerHTML = "<main></main>";
  await polls(open(), WISH);
  expect(document.documentElement.hasAttribute("data-kurogane")).toBe(false);
});

it("counts down an ad and tells the frames inside that it plays", async () => {
  const frame = { postMessage: vi.fn() };
  const page = { frames: [frame], dailymotion: { getPlayer: async () => player, events: {} } } as Record<string, unknown>;
  page.top = page;
  new Function("window", "location", script)(page, { hostname: "www.dailymotion.com" });
  state = { ...state, adIsPlaying: true, adDuration: 30, adTime: 12, adIsSkippable: true, adSkipOffset: 15 };
  await polls(page.__kuroganePage as Page, WISH);
  const badge = document.getElementById("kurogane-ad")!;
  expect(badge.hidden).toBe(false);
  expect(badge.textContent).toBe("Ad \u00b7 0:18 left \u00b7 skipping in 3");
  expect(frame.postMessage).toHaveBeenLastCalledWith({ kuroganeAd: true }, "*");
  state = { ...state, adIsPlaying: false };
  await polls(page.__kuroganePage as Page, WISH);
  expect(badge.hidden).toBe(true);
  expect(frame.postMessage).toHaveBeenLastCalledWith({ kuroganeAd: false }, "*");
  badge.remove();
});

it("presses an ad's Skip inside a frame only while an ad plays, and refuses windows without a click", () => {
  vi.useFakeTimers();
  try {
    const parent = {};
    const listeners: Array<(event: { source: unknown; data: unknown }) => void> = [];
    const open = vi.fn(() => ({}));
    const frame = { top: {}, parent, frames: [], open, addEventListener: (_: string, listen: (typeof listeners)[number]) => listeners.push(listen) } as Record<string, unknown>;
    const navigator = { userActivation: { isActive: false } };
    document.body.innerHTML = '<button id="seek">Skip forward</button><button class="ad-skip">Skip ad</button>';
    for (const button of document.querySelectorAll("button")) {
      button.getBoundingClientRect = () => ({ left: 0, top: 0, width: 80, height: 30 }) as DOMRect;
    }
    const skip = vi.fn();
    const seek = vi.fn();
    document.querySelector(".ad-skip")!.addEventListener("click", skip);
    document.getElementById("seek")!.addEventListener("click", seek);
    new Function("window", "location", "navigator", script)(frame, { hostname: "geo.dailymotion.com" }, navigator);

    expect((frame.open as () => unknown)()).toBeNull();
    navigator.userActivation.isActive = true;
    expect((frame.open as () => unknown)()).toEqual({});

    vi.advanceTimersByTime(1_000);
    expect(skip).not.toHaveBeenCalled();
    for (const listen of listeners) listen({ source: {}, data: { kuroganeAd: true } });
    vi.advanceTimersByTime(1_000);
    expect(skip).not.toHaveBeenCalled();
    for (const listen of listeners) listen({ source: parent, data: { kuroganeAd: true } });
    vi.advanceTimersByTime(500);
    expect(skip).toHaveBeenCalledTimes(1);
    expect(seek).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
