import { expect, it, vi } from "vitest";
import type { Episode, EpisodeData } from "../../lib/api";
import { syncHalo } from "../../lib/halo";
import { render, waitFor } from "../../test/test-utils";
import Player from "./Player";

const media = vi.hoisted(() => ({
  current: null as EpisodeData["sources"][number] | null,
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
    playing: false,
    buffering: false,
    buffered: 0,
    volume: 1,
    muted: false,
    toggle: vi.fn(),
    seekBy: vi.fn(),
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
  name: "Halo fixture",
  url: "https://anime3rb.com/episode/halo-fixture/1",
};

const directSource = {
  label: "720p",
  res: 720,
  premium: false,
  src: "https://cdn.example.test/halo.mp4",
};

const embedSource = {
  label: "TopCinema",
  res: null,
  premium: false,
  src: "https://topcinema.media/embed/film/1",
  target: {
    type: "embed" as const,
    provider: "filehost",
    url: "https://topcinema.media/embed/film/1",
  },
};

it("clears the desktop halo when playback switches to an embedded source", async () => {
  media.current = directSource;
  const view = render(
    <Player
      url={episode.url}
      animeName="Halo fixture"
      animeImage=""
      episode={episode}
      onNext={vi.fn()}
      onProgressSaved={vi.fn()}
    />,
  );
  await waitFor(() => expect(vi.mocked(syncHalo)).toHaveBeenCalledWith({
    src: directSource.src,
    time: 0,
    playing: false,
  }));

  media.current = embedSource;
  view.rerender(
    <Player
      url={episode.url}
      animeName="Halo fixture"
      animeImage=""
      episode={episode}
      onNext={vi.fn()}
      onProgressSaved={vi.fn()}
    />,
  );

  await waitFor(() => expect(vi.mocked(syncHalo)).toHaveBeenLastCalledWith({
    src: "",
    time: 0,
    playing: false,
  }));
});
