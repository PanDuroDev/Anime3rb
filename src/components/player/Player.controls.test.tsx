import { afterEach, expect, it, vi } from "vitest";
import type { Episode, EpisodeData } from "../../lib/api";
import { act, fireEvent } from "@testing-library/react";
import { render } from "../../test/test-utils";
import responsiveCss from "../../styles/base/responsive.css?raw";
import Player from "./Player";

const media = vi.hoisted(() => ({
  current: null as EpisodeData["sources"][number] | null,
  playing: false,
  seekBy: vi.fn(),
  hlsAudioTracks: [],
  selectHlsAudioTrack: vi.fn(),
  hlsSubtitleTracks: [],
  selectHlsSubtitleTrack: vi.fn(),
}));

vi.mock("../../lib/use-player-media-lifecycle", () => ({
  usePlayerMediaLifecycle: () => ({
    data: null,
    current: media.current,
    error: "",
    playbackMessage: "",
    failedSources: [],
    source: 0,
    sourceRetryKey: 0,
    time: 0,
    setTime: vi.fn(),
    duration: 0,
    playing: media.playing,
    buffering: false,
    buffered: 0,
    volume: 1,
    muted: false,
    toggle: vi.fn(),
    seekBy: media.seekBy,
    syncVolume: vi.fn(),
    selectSource: vi.fn(),
    isCurrentEpisode: vi.fn(() => true),
    isLoadedEpisode: vi.fn(() => true),
    updateArtworkForEpisode: vi.fn(),
    hlsAudioTracks: media.hlsAudioTracks,
    selectHlsAudioTrack: media.selectHlsAudioTrack,
    hlsSubtitleTracks: media.hlsSubtitleTracks,
    selectHlsSubtitleTrack: media.selectHlsSubtitleTrack,
    reportExternalProgress: vi.fn(),
  }),
}));

vi.mock("../../lib/ambient", () => ({
  IS_DESKTOP: true,
  readAmbientPreference: () => false,
  readDesktopHaloPreference: () => true,
  shouldGlow: () => true,
  writeAmbientPreference: vi.fn(),
  writeDesktopHaloPreference: vi.fn(),
}));
vi.mock("../../lib/halo", () => ({
  disposeHalo: vi.fn(),
  hideHalo: vi.fn(),
  prepareHalo: vi.fn(),
  showHalo: vi.fn(),
  syncHalo: vi.fn(),
}));

const episode: Episode = {
  number: 1,
  name: "Controls fixture",
  url: "https://anime3rb.com/episode/controls-fixture/1",
};

const directSource = {
  label: "720p",
  res: 720,
  premium: false,
  src: "https://cdn.example.test/volume.mp4",
};

afterEach(() => vi.useRealTimers());

const onNext = vi.fn();
const nextEpisode: Episode = { number: 2, name: "Second", url: "https://anime3rb.com/episode/controls-fixture/2" };

const setup = (playing = false) => {
  onNext.mockClear();
  media.seekBy.mockClear();
  vi.useFakeTimers();
  media.current = directSource;
  media.playing = playing;
  const view = render(
    <Player
      url={episode.url}
      animeName="Controls fixture"
      animeImage=""
      episode={episode}
      next={nextEpisode}
      onNext={onNext}
      onProgressSaved={vi.fn()}
    />,
  );
  const surface = view.container.querySelector<HTMLElement>(".player")!;
  const video = view.container.querySelector("video")!;
  Object.defineProperty(surface, "clientHeight", { value: 200 });
  const bar = view.container.querySelector<HTMLElement>(".volume-feedback")!;
  // jsdom lays nothing out, so every x is on the right half.
  const touch = (clientY: number) => ({ pointerType: "touch", pointerId: 1, clientX: 10, clientY });
  return { surface, video, bar, touch };
};

it("shows the level while a swipe changes the volume, then hides it", () => {
  const { surface, video, bar, touch } = setup();
  expect(bar.classList.contains("is-shown")).toBe(false);

  fireEvent.pointerDown(surface, touch(50));
  fireEvent.pointerMove(surface, touch(150));
  expect(video.volume).toBeCloseTo(0.5);
  expect(bar.classList.contains("is-shown")).toBe(true);
  expect(bar.textContent).toBe("50%");

  fireEvent.pointerMove(surface, touch(290));
  expect(bar.textContent).toBe("0%");
  expect(video.muted).toBe(true);

  act(() => { vi.advanceTimersByTime(2000); });
  expect(bar.classList.contains("is-shown")).toBe(true);
  fireEvent.pointerUp(surface, touch(290));
  act(() => { vi.advanceTimersByTime(900); });
  expect(bar.classList.contains("is-shown")).toBe(false);
});

it("starts from silence when the video is muted, and ignores a tap", () => {
  const { surface, video, bar, touch } = setup();
  video.muted = true;
  fireEvent.pointerDown(surface, touch(100));
  fireEvent.pointerUp(surface, touch(100));
  expect(bar.classList.contains("is-shown")).toBe(false);

  fireEvent.pointerDown(surface, touch(100));
  fireEvent.pointerMove(surface, touch(60));
  expect(bar.textContent).toBe("20%");
  expect(video.muted).toBe(false);
});

it("changes the volume with the up and down arrows and shows the level", () => {
  const { video, bar } = setup();
  video.volume = 0.5;
  fireEvent.keyDown(window, { key: "ArrowUp" });
  expect(video.volume).toBeCloseTo(0.55);
  expect(bar.textContent).toBe("55%");
  expect(bar.classList.contains("is-shown")).toBe(true);
  fireEvent.keyDown(window, { key: "ArrowDown" });
  fireEvent.keyDown(window, { key: "ArrowDown" });
  expect(bar.textContent).toBe("45%");
  act(() => { vi.advanceTimersByTime(900); });
  expect(bar.classList.contains("is-shown")).toBe(false);

  // Lowering a muted video keeps the level it returns to.
  video.muted = true;
  fireEvent.keyDown(window, { key: "ArrowDown" });
  expect(bar.textContent).toBe("0%");
  expect(video.volume).toBeCloseTo(0.45);
});

it("leaves the arrows to the page once the video is scrolled away", () => {
  const { surface, video } = setup();
  video.volume = 0.5;
  surface.getBoundingClientRect = () => ({ top: -900, height: 400 }) as DOMRect;
  expect(fireEvent.keyDown(window, { key: "ArrowUp" })).toBe(true);
  expect(video.volume).toBeCloseTo(0.5);
});

it("goes to the next episode from its button and from Shift+N", () => {
  const { surface } = setup();
  fireEvent.click(surface.querySelector(".next-toggle")!);
  fireEvent.keyDown(window, { key: "n" });
  expect(onNext).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(window, { key: "N", shiftKey: true });
  expect(onNext).toHaveBeenCalledTimes(2);
  expect(onNext).toHaveBeenLastCalledWith(nextEpisode);
});

it("reveals hidden controls when a keyboard shortcut is used", () => {
  const { surface } = setup(true);

  act(() => { vi.advanceTimersByTime(2500); });
  expect(surface.classList.contains("hide")).toBe(true);

  fireEvent.keyDown(window, { key: "ArrowRight" });
  expect(media.seekBy).toHaveBeenCalledWith(5);
  expect(surface.classList.contains("hide")).toBe(false);
});

it("does not hide the playback clock in the narrow desktop media query", () => {
  const smallScreenRules = Array.from(
    responsiveCss.matchAll(/@media \(max-width: 760px\) \{([\s\S]*?)\n\}/g),
    (match) => match[1],
  ).join("\n");
  expect(smallScreenRules).not.toContain(".time { display: none; }");
});

it("opens fullscreen on a double click, but not from a button or a touch", () => {
  const { surface, video, touch } = setup();
  const request = vi.fn(async () => {});
  surface.requestFullscreen = request;
  document.documentElement.requestFullscreen = request;
  fireEvent.doubleClick(surface.querySelector(".seek-forward")!);
  expect(request).not.toHaveBeenCalled();
  fireEvent.pointerDown(surface, touch(10));
  fireEvent.doubleClick(video);
  expect(request).not.toHaveBeenCalled();
  fireEvent.pointerDown(surface, { pointerType: "mouse", pointerId: 2 });
  fireEvent.doubleClick(video);
  expect(request).toHaveBeenCalledTimes(1);
});
