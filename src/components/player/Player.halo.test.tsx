import { expect, it, vi } from "vitest";
import type { Episode, EpisodeData } from "../../lib/api";
import { disposeHalo, prepareHalo, syncHalo } from "../../lib/halo";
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
  shouldGlow: (_enabled: boolean, hasVideo: boolean) => hasVideo,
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

const proxiedSource = {
  label: "1080p",
  res: 1080,
  premium: false,
  src: "https://cdn.example.test/needs-referer.mp4",
  proxied: true,
};

function renderPlayer() {
  return render(
    <Player
      url={episode.url}
      animeName="Halo fixture"
      animeImage=""
      episode={episode}
      onNext={vi.fn()}
      onProgressSaved={vi.fn()}
    />,
  );
}

it("turns the desktop halo off when playback switches to an embedded source", async () => {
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

  await waitFor(() => expect(vi.mocked(disposeHalo)).toHaveBeenCalled());
  expect(vi.mocked(syncHalo)).not.toHaveBeenCalledWith(expect.objectContaining({ src: embedSource.src }));
});

it.each([
  ["another site's page", embedSource],
  ["a file that needs the app's Referer proxy", proxiedSource],
])("never sends the halo %s", async (_name, source) => {
  vi.mocked(syncHalo).mockClear();
  vi.mocked(prepareHalo).mockClear();
  media.current = source;
  renderPlayer();
  await waitFor(() => expect(vi.mocked(disposeHalo)).toHaveBeenCalled());
  expect(vi.mocked(syncHalo)).not.toHaveBeenCalled();
  expect(vi.mocked(prepareHalo)).not.toHaveBeenCalled();
});
