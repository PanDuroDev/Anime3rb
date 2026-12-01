import { fireEvent } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { Episode } from "../lib/api";
import { AUTO_NEXT_STORAGE_KEY } from "../lib/auto-next";
import { render, screen, userEvent } from "../test/test-utils";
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
}));

vi.mock("../lib/use-player-media-lifecycle", () => ({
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
  }),
}));

vi.mock("../lib/ambient", () => ({
  IS_DESKTOP: false,
  readAmbientPreference: () => false,
  shouldGlow: () => false,
  writeAmbientPreference: vi.fn(),
}));
vi.mock("../lib/halo", () => ({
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
  localStorage.removeItem(AUTO_NEXT_STORAGE_KEY);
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
  expect(localStorage.getItem(AUTO_NEXT_STORAGE_KEY)).toBeNull();
});

it("persists the setting and advances exactly once to the supplied next episode", async () => {
  const onNext = vi.fn();
  const user = userEvent.setup();
  const firstRender = renderPlayer(onNext, episode, nextEpisode);

  await user.click(screen.getByRole("button", { name: "Settings" }));
  const autoNext = screen.getByRole("switch", { name: "Auto Next" });
  expect(autoNext.getAttribute("aria-checked")).toBe("false");
  await user.click(autoNext);
  expect(autoNext.getAttribute("aria-checked")).toBe("true");
  expect(localStorage.getItem(AUTO_NEXT_STORAGE_KEY)).toBe("on");
  firstRender.unmount();

  const secondRender = renderPlayer(onNext, episode, nextEpisode);
  await user.click(screen.getByRole("button", { name: "Settings" }));
  expect(screen.getByRole("switch", { name: "Auto Next" }).getAttribute("aria-checked")).toBe("true");

  const video = secondRender.container.querySelector("video");
  expect(video).toBeTruthy();
  endVideo(video!);
  fireEvent.ended(video!);
  expect(onNext).toHaveBeenCalledTimes(1);
  expect(onNext).toHaveBeenCalledWith(nextEpisode);
});

it("leaves the final episode in place when there is no next episode", () => {
  localStorage.setItem(AUTO_NEXT_STORAGE_KEY, "on");
  const onNext = vi.fn();
  const { container } = renderPlayer(onNext, episode);
  const video = container.querySelector("video");
  expect(video).toBeTruthy();
  endVideo(video!);
  expect(onNext).not.toHaveBeenCalled();
});

it("ignores ended events when the active or loaded episode no longer matches", () => {
  localStorage.setItem(AUTO_NEXT_STORAGE_KEY, "on");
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
  localStorage.setItem(AUTO_NEXT_STORAGE_KEY, "on");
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
  endVideo(oldVideo as HTMLVideoElement);
  expect(onNext).not.toHaveBeenCalled();

  const activeVideo = container.querySelector("video");
  expect(activeVideo).toBeTruthy();
  unmount();
  endVideo(activeVideo as HTMLVideoElement);
  expect(onNext).not.toHaveBeenCalled();
});
