import { act, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { writeAutoSkipOpeningPreference } from "../lib/auto-skip";
import { render } from "../test/test-utils";
import Player from "./Player";

const api = vi.hoisted(() => ({
  skips: vi.fn(),
}));
const media = vi.hoisted(() => ({
  time: 100,
  duration: 1200,
  playing: false,
  setTime: vi.fn(),
  toggle: vi.fn(),
  seekBy: vi.fn(),
  syncVolume: vi.fn(),
  selectSource: vi.fn(),
  isCurrentEpisode: vi.fn(() => true),
  isLoadedEpisode: vi.fn(() => true),
  updateArtworkForEpisode: vi.fn(),
  hlsAudioTracks: [],
  selectHlsAudioTrack: vi.fn(),
  hlsSubtitleTracks: [],
  selectHlsSubtitleTrack: vi.fn(),
}));

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, skips: api.skips };
});

vi.mock("../lib/use-player-media-lifecycle", () => ({
  usePlayerMediaLifecycle: () => ({
    data: null,
    current: null,
    error: "",
    playbackMessage: "",
    failedSources: [],
    source: 0,
    sourceRetryKey: 0,
    time: media.time,
    setTime: media.setTime,
    duration: media.duration,
    playing: media.playing,
    buffering: false,
    buffered: 0,
    volume: 1,
    muted: false,
    toggle: media.toggle,
    seekBy: media.seekBy,
    syncVolume: media.syncVolume,
    selectSource: media.selectSource,
    isCurrentEpisode: media.isCurrentEpisode,
    isLoadedEpisode: media.isLoadedEpisode,
    updateArtworkForEpisode: media.updateArtworkForEpisode,
    hlsAudioTracks: media.hlsAudioTracks,
    selectHlsAudioTrack: media.selectHlsAudioTrack,
    hlsSubtitleTracks: media.hlsSubtitleTracks,
    selectHlsSubtitleTrack: media.selectHlsSubtitleTrack,
  }),
}));

vi.mock("../lib/ambient", () => ({
  IS_DESKTOP: false,
  readAmbientPreference: () => false,
  readDesktopHaloPreference: () => false,
  shouldGlow: () => false,
  writeAmbientPreference: vi.fn(),
  writeDesktopHaloPreference: vi.fn(),
}));
vi.mock("../lib/halo", () => ({
  disposeHalo: vi.fn(),
  hideHalo: vi.fn(),
  prepareHalo: vi.fn(),
  showHalo: vi.fn(),
  syncHalo: vi.fn(),
}));

const episode = {
  number: 1,
  name: "Episode 1",
  url: "https://anime3rb.com/episode/auto-skip-fixture/1",
};

function renderPlayer() {
  const view = render(
    <Player
      url={episode.url}
      animeName="Auto Skip Fixture"
      animeImage=""
      episode={episode}
      onNext={vi.fn()}
      onProgressSaved={vi.fn()}
    />,
  );
  const video = view.container.querySelector("video")!;
  Object.defineProperties(video, {
    duration: { configurable: true, value: 1200 },
    currentTime: { configurable: true, writable: true, value: 100 },
    paused: { configurable: true, writable: true, value: false },
  });
  return { ...view, video };
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  media.time = 100;
  media.duration = 1200;
  media.playing = false;
  media.isCurrentEpisode.mockReturnValue(true);
  media.isLoadedEpisode.mockReturnValue(true);
  api.skips.mockResolvedValue({
    ranges: [{ start: 90, end: 180 }],
    autoRanges: [{ start: 90, end: 180, kind: "opening" }],
  });
});

it("keeps Auto Skip off by default, then applies a live preference change without restarting playback", async () => {
  const { video } = renderPlayer();
  await waitFor(() => expect(api.skips).toHaveBeenCalledTimes(1));

  fireEvent.timeUpdate(video);
  expect(video.currentTime).toBe(100);

  writeAutoSkipOpeningPreference(true);
  await waitFor(() => {
    fireEvent.timeUpdate(video);
    expect(video.currentTime).toBe(180);
  });
  expect(media.setTime).toHaveBeenCalledWith(180);
});

it("applies a verified marker at most once even after the playhead is manually moved back", async () => {
  writeAutoSkipOpeningPreference(true);
  const { video } = renderPlayer();
  await waitFor(() => expect(api.skips).toHaveBeenCalledTimes(1));

  await waitFor(() => {
    fireEvent.timeUpdate(video);
    expect(video.currentTime).toBe(180);
  });

  video.currentTime = 100;
  fireEvent.timeUpdate(video);
  expect(video.currentTime).toBe(100);
});

it("keeps the manual Skip button available when Auto Skip is disabled", async () => {
  const { container, video } = renderPlayer();
  const manualSkip = container.querySelector<HTMLButtonElement>(".pill.skip")!;
  await waitFor(() => expect(manualSkip.hidden).toBe(false));

  expect(video.currentTime).toBe(100);
  fireEvent.click(manualSkip);
  expect(video.currentTime).toBe(180);
});

it("commits a seek drag only when the pointer is released", () => {
  const { video, getByRole } = renderPlayer();
  const seek = getByRole("slider", { name: "Seek" }) as HTMLInputElement;

  fireEvent.pointerDown(seek);
  fireEvent.change(seek, { target: { value: "300" } });
  fireEvent.change(seek, { target: { value: "900" } });
  expect(video.currentTime).toBe(100);

  fireEvent.pointerUp(seek);
  expect(video.currentTime).toBe(900);
  expect(media.setTime).toHaveBeenLastCalledWith(900);
});

it("commits a keyboard seek immediately", () => {
  const { video, getByRole } = renderPlayer();
  const seek = getByRole("slider", { name: "Seek" }) as HTMLInputElement;

  fireEvent.change(seek, { target: { value: "240" } });
  expect(video.currentTime).toBe(240);
  expect(media.setTime).toHaveBeenLastCalledWith(240);
});

it("ignores a seek until the media duration is known", () => {
  media.duration = 0;
  const { video, getByRole } = renderPlayer();
  Object.defineProperty(video, "duration", { configurable: true, value: 0 });
  const seek = getByRole("slider", { name: "Seek" }) as HTMLInputElement;

  fireEvent.change(seek, { target: { value: "240" } });
  expect(video.currentTime).toBe(100);
  expect(media.setTime).not.toHaveBeenCalled();
});

it("keeps play shortcuts working while the seek slider is focused", () => {
  const { getByRole } = renderPlayer();
  const seek = getByRole("slider", { name: "Seek" }) as HTMLInputElement;
  seek.focus();

  fireEvent.keyDown(seek, { key: " " });
  expect(media.toggle).toHaveBeenCalled();

  fireEvent.keyDown(seek, { key: "ArrowRight" });
  expect(media.seekBy).toHaveBeenCalledOnce();
  expect(media.seekBy).toHaveBeenCalledWith(5);
});

it("reveals hidden controls on a touch tap without toggling playback", () => {
  vi.useFakeTimers();
  try {
    media.playing = true;
    const { container } = renderPlayer();
    const surface = container.querySelector<HTMLElement>(".player")!;
    const tap = () => {
      fireEvent.pointerDown(surface, { pointerType: "touch", pointerId: 1, clientX: 10, clientY: 10 });
      fireEvent.pointerUp(surface, { pointerType: "touch", pointerId: 1, clientX: 10, clientY: 10 });
    };

    tap();
    act(() => vi.advanceTimersByTime(300));
    expect(media.toggle).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(2500));
    expect(surface.classList.contains("hide")).toBe(true);

    media.toggle.mockClear();
    tap();
    act(() => vi.advanceTimersByTime(400));
    expect(surface.classList.contains("hide")).toBe(false);
    expect(media.toggle).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("does not press a control with the tap that reveals hidden controls", () => {
  vi.useFakeTimers();
  try {
    media.playing = true;
    const { container, getByRole } = renderPlayer();
    const surface = container.querySelector<HTMLElement>(".player")!;
    act(() => vi.advanceTimersByTime(3000));
    expect(surface.classList.contains("hide")).toBe(true);

    // On a phone the click lands on whichever control appears under the finger.
    const settings = getByRole("button", { name: "Settings" });
    fireEvent.pointerDown(settings, { pointerType: "touch", pointerId: 2, clientX: 300, clientY: 200 });
    fireEvent.pointerUp(settings, { pointerType: "touch", pointerId: 2, clientX: 300, clientY: 200 });
    fireEvent.click(settings);
    expect(surface.classList.contains("hide")).toBe(false);
    expect(settings.getAttribute("aria-expanded")).not.toBe("true");
    expect(container.querySelector(".panel:not([hidden])")).toBeNull();

    // Once the controls are visible, the next tap works normally.
    act(() => vi.advanceTimersByTime(800));
    fireEvent.pointerDown(settings, { pointerType: "touch", pointerId: 3, clientX: 300, clientY: 200 });
    fireEvent.pointerUp(settings, { pointerType: "touch", pointerId: 3, clientX: 300, clientY: 200 });
    fireEvent.click(settings);
    expect(container.querySelector(".panel:not([hidden])")).not.toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it("does not auto-seek when playback is paused or the marker end boundary has passed", async () => {
  writeAutoSkipOpeningPreference(true);
  const { video } = renderPlayer();
  await waitFor(() => expect(api.skips).toHaveBeenCalledTimes(1));

  Object.defineProperty(video, "paused", { configurable: true, value: true });
  fireEvent.timeUpdate(video);
  expect(video.currentTime).toBe(100);

  Object.defineProperty(video, "paused", { configurable: true, value: false });
  video.currentTime = 180;
  fireEvent.timeUpdate(video);
  expect(video.currentTime).toBe(180);
});

it("keeps shortcuts working after a player button was clicked, without pressing it again", () => {
  const { getByRole } = renderPlayer();
  const fullscreen = getByRole("button", { name: /full ?screen/i });
  fullscreen.focus();

  const space = fireEvent.keyDown(fullscreen, { key: " " });
  expect(media.toggle).toHaveBeenCalledOnce();
  // The default (activating the focused button) is cancelled.
  expect(space).toBe(false);

  fireEvent.keyDown(fullscreen, { key: "ArrowLeft" });
  expect(media.seekBy).toHaveBeenCalledWith(-5);
});

it("asks the episode's own provider for skip times and retries after a failed lookup", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    api.skips.mockRejectedValueOnce(new Error("offline"));
    renderPlayer();
    await waitFor(() => expect(api.skips).toHaveBeenCalledTimes(1));
    expect(api.skips).toHaveBeenLastCalledWith(expect.any(String), expect.any(Number), 1200, "anime3rb");

    await act(async () => { vi.advanceTimersByTime(4500); });
    await waitFor(() => expect(api.skips).toHaveBeenCalledTimes(2));
  } finally {
    vi.useRealTimers();
  }
});
