import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, userEvent, waitFor } from "../test/test-utils";
import Player from "./Player";

const media = vi.hoisted(() => ({
  source: 0,
  setTime: vi.fn(),
  toggle: vi.fn(),
  seekBy: vi.fn(),
  syncVolume: vi.fn(),
  selectSource: vi.fn(),
  isCurrentEpisode: vi.fn(() => false),
  isLoadedEpisode: vi.fn(() => false),
  updateArtworkForEpisode: vi.fn(),
  hlsAudioTracks: [],
  selectHlsAudioTrack: vi.fn(),
  hlsSubtitleTracks: [],
  selectHlsSubtitleTrack: vi.fn(),
}));

vi.mock("../lib/use-player-media-lifecycle", () => ({
  usePlayerMediaLifecycle: () => ({
    data: null,
    current: null,
    error: "",
    playbackMessage: "",
    failedSources: [],
    source: media.source,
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

const firstEpisodeUrl = "https://anime3rb.com/episode/playback-speed-fixture/1";

function playerElement(url = firstEpisodeUrl, number = 1) {
  return (
    <Player
      url={url}
      animeName="Playback Speed Fixture"
      animeImage=""
      episode={{ number, name: `Episode ${number}`, url }}
      onNext={vi.fn()}
      onProgressSaved={vi.fn()}
    />
  );
}

beforeEach(() => {
  media.source = 0;
});

it("keeps the selected speed across source replacement and resets to 1×", async () => {
  const user = userEvent.setup();
  const { container, rerender } = render(playerElement());
  const firstVideo = container.querySelector("video");
  expect(firstVideo).not.toBeNull();

  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(screen.getByRole("button", { name: "Open playback speed settings" }));
  await user.click(screen.getByRole("radio", { name: "Set playback speed to 1.5×" }));
  await waitFor(() => expect(firstVideo?.playbackRate).toBe(1.5));

  // The Player remains mounted while its keyed HTMLVideoElement is replaced
  // for a different quality/source within this same episode.
  media.source = 1;
  rerender(playerElement());
  const replacementVideo = container.querySelector("video");
  expect(replacementVideo).not.toBeNull();
  expect(replacementVideo).not.toBe(firstVideo);
  await waitFor(() => expect(replacementVideo?.playbackRate).toBe(1.5));

  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(screen.getByRole("button", { name: "Open playback speed settings" }));
  await user.click(screen.getByRole("radio", { name: "Set playback speed to 1×" }));
  await waitFor(() => expect(replacementVideo?.playbackRate).toBe(1));

  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(screen.getByRole("button", { name: "Open playback speed settings" }));
  await user.click(screen.getByRole("radio", { name: "Set playback speed to 2×" }));
  await waitFor(() => expect(replacementVideo?.playbackRate).toBe(2));

  // A new episode starts from the normal rate rather than carrying the old
  // episode's temporary preference forward.
  const nextEpisodeUrl = "https://anime3rb.com/episode/playback-speed-fixture/2";
  media.source = 0;
  rerender(playerElement(nextEpisodeUrl, 2));
  const nextVideo = container.querySelector("video");
  expect(nextVideo).not.toBeNull();
  expect(nextVideo).not.toBe(replacementVideo);
  await waitFor(() => expect(nextVideo?.playbackRate).toBe(1));
});
