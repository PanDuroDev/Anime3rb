import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, userEvent } from "../../test/test-utils";
import type { Source } from "../../lib/api";
import Player from "./Player";

const media = vi.hoisted(() => ({
  source: 0,
  selectSource: vi.fn(),
  selectHlsLevel: vi.fn(),
  hlsLevels: [] as { index: number; label: string; height: number | null }[],
  hlsLevel: -1,
  sources: [
    {
      label: "720p",
      res: 720,
      premium: false,
      src: "https://cdn-a.example.test/episode-720.mp4",
      providerId: "anime3rb",
      serverId: "cdn-a.example.test",
      serverName: "cdn-a.example.test",
    },
    {
      label: "720p",
      res: 720,
      premium: false,
      src: "https://cdn-b.example.test/episode-720.mp4",
      providerId: "anime3rb",
      serverId: "cdn-b.example.test",
      serverName: "cdn-b.example.test",
    },
    {
      label: "Unknown quality",
      res: null,
      premium: false,
      src: "https://cdn-c.example.test/episode-auto.mp4",
      providerId: "anime3rb",
      serverId: "cdn-c.example.test",
      serverName: "cdn-c.example.test",
    },
  ] as Source[],
}));

vi.mock("../../lib/use-player-media-lifecycle", () => ({
  usePlayerMediaLifecycle: () => ({
    data: { sources: media.sources, poster: "", thumbs: "", thumbnail_page: "" },
    current: media.sources[media.source],
    error: "",
    playbackMessage: "",
    failedSources: [],
    source: media.source,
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
    selectSource: media.selectSource,
    isCurrentEpisode: vi.fn(() => false),
    isLoadedEpisode: vi.fn(() => false),
    updateArtworkForEpisode: vi.fn(),
    hlsAudioTracks: [],
    selectHlsAudioTrack: vi.fn(),
    hlsSubtitleTracks: [],
    selectHlsSubtitleTrack: vi.fn(),
    hlsLevels: media.hlsLevels,
    hlsLevel: media.hlsLevel,
    selectHlsLevel: media.selectHlsLevel,
  }),
}));

vi.mock("../../lib/api", () => ({
  formatTime: (seconds: number) => String(seconds),
  loadCues: vi.fn(async () => []),
  progressEntryFor: () => undefined,
  thumbnailInfo: vi.fn(async () => ({ poster: "", thumbs: "" })),
  skips: vi.fn(async () => ({ ranges: [], autoRanges: [] })),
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

const episodeUrl = "https://anime3rb.com/episode/server-selection/1";

function renderPlayer() {
  return render(
    <Player
      url={episodeUrl}
      progressIdentity={{
        providerId: "anime3rb",
        mediaId: "anime3rb:server-selection",
        mediaUrl: "https://anime3rb.com/titles/server-selection",
      }}
      animeName="Server Selection"
      animeImage=""
      episode={{ number: 1, name: "Episode 1", url: episodeUrl }}
      onNext={vi.fn()}
      onProgressSaved={vi.fn()}
    />,
  );
}

beforeEach(() => {
  media.source = 0;
  media.hlsLevels = [];
  media.hlsLevel = -1;
  media.selectSource.mockClear();
  media.selectHlsLevel.mockClear();
});

it("shows distinct servers even when they provide the same quality", async () => {
  const user = userEvent.setup();
  renderPlayer();

  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(screen.getByRole("button", { name: "Open server settings" }));

  expect(screen.getByRole("dialog", { name: "Server settings" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Use server cdn-a.example.test" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Use server cdn-b.example.test" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Use server cdn-c.example.test" })).toBeTruthy();

  await user.click(screen.getByRole("radio", { name: "Use server cdn-b.example.test" }));
  expect(media.selectSource).toHaveBeenCalledWith(1);
});

it("lists native HLS qualities instead of server names", async () => {
  const user = userEvent.setup();
  media.hlsLevels = [
    { index: 0, label: "480p", height: 480 },
    { index: 1, label: "720p", height: 720 },
    { index: 2, label: "1080p", height: 1080 },
  ];
  renderPlayer();

  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(screen.getByRole("button", { name: "Open quality settings" }));

  expect(screen.getByRole("button", { name: "Automatic quality" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Set quality 1080p" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Set quality 720p" }));
  expect(media.selectHlsLevel).toHaveBeenCalledWith(1);
});

it("groups quality entries under each server and retains unknown-quality servers", async () => {
  const user = userEvent.setup();
  const { container } = renderPlayer();

  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(screen.getByRole("button", { name: "Open quality settings" }));

  expect(container.querySelectorAll(".playback-server-group")).toHaveLength(3);
  expect(screen.getByText("cdn-a.example.test")).toBeTruthy();
  expect(screen.getByText("cdn-b.example.test")).toBeTruthy();
  expect(screen.getByText("cdn-c.example.test")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Unknown quality" })).toBeTruthy();
});
