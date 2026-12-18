import { act, fireEvent } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { Episode } from "../../lib/api";
import { writeAutoNextPreference } from "../../lib/auto-next";
import { allowOneMoreEpisode, getSleepState, reportSleepPlayback, resetSleepForTests, setSleepSettings } from "../../lib/sleep-mode";
import { render } from "../../test/test-utils";
import Player from "./Player";

const media = vi.hoisted(() => ({
  setTime: vi.fn(),
  toggle: vi.fn(),
  seekBy: vi.fn(),
  syncVolume: vi.fn(),
  selectSource: vi.fn(),
  isCurrentEpisode: vi.fn(),
  isLoadedEpisode: vi.fn(),
  updateArtworkForEpisode: vi.fn(),
  hlsAudioTracks: [],
  selectHlsAudioTrack: vi.fn(),
  hlsSubtitleTracks: [],
  selectHlsSubtitleTrack: vi.fn(),
}));

vi.mock("../../lib/use-player-media-lifecycle", () => ({
  usePlayerMediaLifecycle: () => ({
    data: null,
    current: null,
    error: "",
    playbackMessage: "",
    failedSources: [],
    source: 0,
    sourceRetryKey: 0,
    time: 0,
    setTime: media.setTime,
    duration: 0,
    playing: false,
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

vi.mock("../../lib/ambient", () => ({
  IS_DESKTOP: false,
  readAmbientPreference: () => false,
  readDesktopHaloPreference: () => false,
  shouldGlow: () => false,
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
  name: "Episode 1",
  url: "https://anime3rb.com/episode/auto-next-fixture/1",
};
const nextEpisode: Episode = {
  number: 2,
  name: "Episode 2",
  url: "https://anime3rb.com/episode/auto-next-fixture/2",
};

function endVideo(node: HTMLVideoElement) {
  Object.defineProperty(node, "ended", { configurable: true, value: true });
  fireEvent.ended(node);
}

function renderPlayer(onNext: (item: Episode) => void, active = episode, next?: Episode) {
  return render(
    <Player
      url={active.url}
      animeName="Auto Next Fixture"
      animeImage=""
      episode={active}
      next={next}
      onNext={onNext}
      onProgressSaved={vi.fn()}
    />,
  );
}

beforeEach(() => {
  localStorage.clear();
  media.isCurrentEpisode.mockReturnValue(true);
  media.isLoadedEpisode.mockReturnValue(true);
});

it("keeps Auto Next disabled by default", () => {
  const onNext = vi.fn();
  const { container } = renderPlayer(onNext, episode, nextEpisode);
  const video = container.querySelector("video");
  expect(video).toBeTruthy();
  endVideo(video!);
  expect(onNext).not.toHaveBeenCalled();
});

it("advances exactly once to the supplied next episode when enabled in app settings", () => {
  writeAutoNextPreference(true);
  const onNext = vi.fn();
  const { container } = renderPlayer(onNext, episode, nextEpisode);
  const video = container.querySelector("video");
  expect(video).toBeTruthy();

  endVideo(video!);
  fireEvent.ended(video!);
  expect(onNext).toHaveBeenCalledTimes(1);
  expect(onNext).toHaveBeenCalledWith(nextEpisode);
});
it("leaves the final episode in place when there is no next episode", () => {
  writeAutoNextPreference(true);
  const onNext = vi.fn();
  const { container } = renderPlayer(onNext, episode);
  const video = container.querySelector("video");
  expect(video).toBeTruthy();
  endVideo(video!);
  expect(onNext).not.toHaveBeenCalled();
});

it("ignores ended events when the active or loaded episode no longer matches", () => {
  writeAutoNextPreference(true);
  const onNext = vi.fn();
  const { container } = renderPlayer(onNext, episode, nextEpisode);
  const video = container.querySelector("video");
  expect(video).toBeTruthy();

  media.isCurrentEpisode.mockReturnValue(false);
  endVideo(video!);
  media.isCurrentEpisode.mockReturnValue(true);
  media.isLoadedEpisode.mockReturnValue(false);
  fireEvent.ended(video!);

  expect(onNext).not.toHaveBeenCalled();
});

it("detaches the ended listener from an old episode and when playback is unmounted", () => {
  writeAutoNextPreference(true);
  const onNext = vi.fn();
  const { container, rerender, unmount } = renderPlayer(onNext, episode, nextEpisode);
  const oldVideo = container.querySelector("video");
  expect(oldVideo).toBeTruthy();

  rerender(
    <Player
      url={nextEpisode.url}
      animeName="Auto Next Fixture"
      animeImage=""
      episode={nextEpisode}
      next={undefined}
      onNext={onNext}
      onProgressSaved={vi.fn()}
    />,
  );
  // The same video node now carries the next episode for PiP continuity.
  // A queued end event must not advance again while that episode is loading.
  media.isLoadedEpisode.mockReturnValue(false);
  endVideo(oldVideo as HTMLVideoElement);
  expect(onNext).not.toHaveBeenCalled();

  const activeVideo = container.querySelector("video");
  expect(activeVideo).toBe(oldVideo);
  media.isLoadedEpisode.mockReturnValue(true);
  unmount();
  endVideo(activeVideo as HTMLVideoElement);
  expect(onNext).not.toHaveBeenCalled();
});

it("lets Sleep mode hold the next episode until it is answered", () => {
  writeAutoNextPreference(true);
  const onNext = vi.fn();
  const view = renderPlayer(onNext, episode, nextEpisode);
  // The lifecycle is mocked and never plays, so the session is started here.
  act(() => {
    setSleepSettings({ enabled: true, episodeLimit: 1 });
    reportSleepPlayback(true);
  });
  expect(view.container.querySelector(".sleep-chip")?.textContent).toBe("0/1");
  endVideo(view.container.querySelector("video")!);
  expect(onNext).not.toHaveBeenCalled();
  expect(getSleepState().warning?.reason).toBe("limit");
  act(() => allowOneMoreEpisode());
  expect(onNext).toHaveBeenCalledExactlyOnceWith(nextEpisode);
  localStorage.clear();
  act(() => resetSleepForTests());
});

it("turns Sleep mode on from the player's own menu", () => {
  const view = renderPlayer(vi.fn());
  fireEvent.click(view.getByRole("button", { name: "Settings" }));
  fireEvent.click(view.getByRole("button", { name: "Open Sleep mode settings" }));
  fireEvent.click(view.getByRole("switch", { name: "Sleep mode" }));
  expect(getSleepState().settings.enabled).toBe(true);
  localStorage.clear();
  act(() => resetSleepForTests());
});
