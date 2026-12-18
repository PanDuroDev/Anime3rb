import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { render, screen, userEvent, waitFor } from "../../test/test-utils";
import type { Source } from "../../lib/api";
import Player from "./Player";

const media = vi.hoisted(() => ({
  source: 0,
  selectSource: vi.fn(),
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
    {
      label: "TopCinema",
      res: null,
      premium: false,
      src: "https://topcinema.media/embed/film/1",
      target: {
        type: "embed",
        provider: "filehost",
        url: "https://topcinema.media/embed/film/1",
      },
    },
  ] as Source[],
}));

vi.mock("../../lib/use-player-media-lifecycle", async () => {
  const React = await import("react");
  return {
    usePlayerMediaLifecycle: () => {
      const [, setVersion] = React.useState(0);
      const selectSource = (index: number) => {
        media.selectSource(index);
        media.source = index;
        setVersion((version: number) => version + 1);
      };
      return {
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
        selectSource,
        isCurrentEpisode: vi.fn(() => false),
        isLoadedEpisode: vi.fn(() => false),
        updateArtworkForEpisode: vi.fn(),
        reportExternalProgress: vi.fn(),
        hlsAudioTracks: [],
        selectHlsAudioTrack: vi.fn(),
        hlsSubtitleTracks: [],
        selectHlsSubtitleTrack: vi.fn(),
      };
    },
  };
});

vi.mock("../../lib/api", () => ({
  formatTime: (seconds: number) => String(seconds),
  loadCues: vi.fn(async () => []),
  progressEntryFor: () => undefined,
  thumbnailInfo: vi.fn(async () => ({ poster: "", thumbs: "" })),
  skips: vi.fn(async () => ({ ranges: [], autoRanges: [] })),
}));

vi.mock("../../lib/ambient", () => ({
  IS_DESKTOP: true,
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

const episodeUrl = "https://anime3rb.com/episode/pip-fixture/1";
const nextEpisode = {
  number: 2,
  name: "Episode 2",
  url: "https://anime3rb.com/episode/pip-fixture/2",
};
let restorePictureInPicture: (() => void) | null = null;

const pipOriginalDescriptors: Array<{ target: object; key: PropertyKey; descriptor?: PropertyDescriptor }> = [
  { target: document, key: "pictureInPictureEnabled", descriptor: Object.getOwnPropertyDescriptor(document, "pictureInPictureEnabled") },
  { target: document, key: "pictureInPictureElement", descriptor: Object.getOwnPropertyDescriptor(document, "pictureInPictureElement") },
  { target: document, key: "exitPictureInPicture", descriptor: Object.getOwnPropertyDescriptor(document, "exitPictureInPicture") },
  { target: HTMLVideoElement.prototype, key: "requestPictureInPicture", descriptor: Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, "requestPictureInPicture") },
];

function installPictureInPicture() {
  let activeElement: HTMLVideoElement | null = null;
  const request = vi.fn(function (this: HTMLVideoElement) {
    activeElement = this;
    this.dispatchEvent(new Event("enterpictureinpicture"));
    return Promise.resolve({} as PictureInPictureWindow);
  });
  const exit = vi.fn(async () => {
    const previous = activeElement;
    activeElement = null;
    previous?.dispatchEvent(new Event("leavepictureinpicture"));
  });

  Object.defineProperty(document, "pictureInPictureEnabled", { configurable: true, value: true });
  Object.defineProperty(document, "pictureInPictureElement", { configurable: true, get: () => activeElement });
  Object.defineProperty(document, "exitPictureInPicture", { configurable: true, value: exit });
  Object.defineProperty(HTMLVideoElement.prototype, "requestPictureInPicture", { configurable: true, value: request });

  return {
    request,
    exit,
    get activeElement() {
      return activeElement;
    },
    clearActive() {
      activeElement = null;
    },
  };
}

function restorePictureInPictureEnvironment() {
  for (const { target, key, descriptor } of pipOriginalDescriptors) {
    if (descriptor) Object.defineProperty(target, key, descriptor);
    else Reflect.deleteProperty(target, key);
  }
}

function renderPlayer(activeEpisode = { number: 1, name: "Episode 1", url: episodeUrl }) {
  return render(
    <Player
      url={activeEpisode.url}
      progressIdentity={{
        providerId: "anime3rb",
        mediaId: "anime3rb:pip-fixture",
        mediaUrl: "https://anime3rb.com/titles/pip-fixture",
      }}
      animeName="PiP Fixture"
      animeImage=""
      episode={activeEpisode}
      onNext={vi.fn()}
      onProgressSaved={vi.fn()}
    />,
  );
}

beforeEach(() => {
  media.source = 0;
  media.selectSource.mockClear();
});

afterEach(() => {
  restorePictureInPicture?.();
  restorePictureInPicture = null;
  Reflect.deleteProperty(window, "Anime3rbAndroid");
});

it("tracks PiP entry and exit and restores PiP on the same video after a source switch", async () => {
  const pip = installPictureInPicture();
  restorePictureInPicture = restorePictureInPictureEnvironment;
  const user = userEvent.setup();
  const view = renderPlayer();
  const video = view.container.querySelector("video");
  const pipButton = await screen.findByRole("button", { name: "Picture in picture" });
  await user.click(pipButton);
  await waitFor(() => expect(pipButton.getAttribute("aria-pressed")).toBe("true"));
  expect(pip.request).toHaveBeenCalledTimes(1);
  expect(pip.activeElement).toBe(video);

  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(screen.getByRole("button", { name: "Open server settings" }));
  // Simulate a WebView that exits PiP while reloading the media element.
  pip.clearActive();
  await user.click(screen.getByRole("radio", { name: "Use server cdn-b.example.test" }));

  expect(media.selectSource).toHaveBeenCalledWith(1);
  expect(view.container.querySelector("video")).toBe(video);
  fireEvent.loadedMetadata(video as HTMLVideoElement);

  await waitFor(() => expect(pip.request).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(pip.activeElement).toBe(video));
  await waitFor(() => expect(pipButton.getAttribute("aria-pressed")).toBe("true"));

  await user.click(pipButton);
  await waitFor(() => expect(pipButton.getAttribute("aria-pressed")).toBe("false"));
  expect(pip.exit).toHaveBeenCalledTimes(1);
});

it("keeps PiP active when Auto Next changes the episode", async () => {
  const pip = installPictureInPicture();
  restorePictureInPicture = restorePictureInPictureEnvironment;
  const view = renderPlayer();
  const video = view.container.querySelector("video");
  const pipButton = await screen.findByRole("button", { name: "Picture in picture" });

  await userEvent.setup().click(pipButton);
  await waitFor(() => expect(pipButton.getAttribute("aria-pressed")).toBe("true"));
  expect(pip.activeElement).toBe(video);

  // Simulate a WebView which drops PiP while the next episode is loaded.
  pip.clearActive();
  view.rerender(
    <Player
      url={nextEpisode.url}
      progressIdentity={{
        providerId: "anime3rb",
        mediaId: "anime3rb:pip-fixture",
        mediaUrl: "https://anime3rb.com/titles/pip-fixture",
      }}
      animeName="PiP Fixture"
      animeImage=""
      episode={nextEpisode}
      onNext={vi.fn()}
      onProgressSaved={vi.fn()}
    />,
  );

  expect(view.container.querySelector("video")).toBe(video);
  fireEvent.loadedMetadata(video as HTMLVideoElement);
  await waitFor(() => expect(pip.request).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(pip.activeElement).toBe(video));
  await waitFor(() => expect(pipButton.getAttribute("aria-pressed")).toBe("true"));
});

it("hides PiP for embedded playback", async () => {
  installPictureInPicture();
  restorePictureInPicture = restorePictureInPictureEnvironment;
  media.source = 3;

  const view = renderPlayer();
  await waitFor(() => expect(screen.queryByRole("button", { name: "Picture in picture" })).toBeNull());
  expect(view.container.querySelector("iframe")).not.toBeNull();
  expect(view.container.querySelector("video")).toBeNull();
});

it("guards platforms without the app's native video PiP support", async () => {
  installPictureInPicture();
  restorePictureInPicture = restorePictureInPictureEnvironment;
  Object.defineProperty(window, "Anime3rbAndroid", {
    configurable: true,
    value: {
      setPlayerUiState: vi.fn(),
      setPlayerPlaybackActive: vi.fn(),
    },
  });

  renderPlayer();
  await waitFor(() => expect(screen.queryByRole("button", { name: "Picture in picture" })).toBeNull());
});

it("hides PiP when the browser API is unavailable", async () => {
  restorePictureInPicture = restorePictureInPictureEnvironment;
  renderPlayer();
  await waitFor(() => expect(screen.queryByRole("button", { name: "Picture in picture" })).toBeNull());
});

it("offers consistently named player modes on desktop but not on a phone", async () => {
  installPictureInPicture();
  restorePictureInPicture = restorePictureInPictureEnvironment;
  const desktop = renderPlayer();
  const theaterButton = await screen.findByRole("button", { name: "Theater mode" });
  const pipButton = screen.getByRole("button", { name: "Picture in picture" });
  const fullscreenButton = screen.getByRole("button", { name: "Fullscreen" });
  expect(theaterButton.getAttribute("title")).toBe("Theater mode");
  expect(pipButton.getAttribute("title")).toBe("Picture in picture");
  expect(fullscreenButton.getAttribute("title")).toBe("Fullscreen (F)");

  fireEvent.contextMenu(desktop.container.querySelector(".player")!, { clientX: 80, clientY: 60 });
  expect(await screen.findByRole("menuitem", { name: "Theater mode" })).toBeTruthy();
  expect(screen.getByRole("menuitem", { name: "Picture in picture" })).toBeTruthy();
  expect(screen.getByRole("menuitem", { name: "Fullscreen" })).toBeTruthy();
  desktop.unmount();

  Object.defineProperty(window, "Anime3rbAndroid", {
    configurable: true,
    value: {
      setPlayerUiState: vi.fn(),
      setPlayerPlaybackActive: vi.fn(),
    },
  });
  renderPlayer();
  await screen.findByRole("button", { name: "Settings" });
  expect(screen.queryByRole("button", { name: "Theater mode" })).toBeNull();
});
