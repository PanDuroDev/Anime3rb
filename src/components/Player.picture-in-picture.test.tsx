import { fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Episode } from "../lib/api";
import { render, screen, waitFor } from "../test/test-utils";
import Player from "./Player";

const environment = vi.hoisted(() => ({
  isEmbedded: vi.fn(() => false),
}));
const media = vi.hoisted(() => ({
  setTime: vi.fn(),
  toggle: vi.fn(),
  seekBy: vi.fn(),
  syncVolume: vi.fn(),
  selectSource: vi.fn(),
  isCurrentEpisode: vi.fn(() => false),
  isLoadedEpisode: vi.fn(() => false),
  updateArtworkForEpisode: vi.fn(),
}));

vi.mock("../lib/picture-in-picture", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/picture-in-picture")>();
  return { ...actual, isEmbeddedContext: environment.isEmbedded };
});

vi.mock("../lib/use-player-media-lifecycle", () => ({
  usePlayerMediaLifecycle: () => ({
    data: null, current: null, error: "", playbackMessage: "", failedSources: [],
    source: 0, sourceRetryKey: 0, time: 0, setTime: media.setTime, duration: 0,
    playing: false, buffering: false, buffered: 0, volume: 1, muted: false,
    toggle: media.toggle, seekBy: media.seekBy, syncVolume: media.syncVolume,
    selectSource: media.selectSource, isCurrentEpisode: media.isCurrentEpisode,
    isLoadedEpisode: media.isLoadedEpisode, updateArtworkForEpisode: media.updateArtworkForEpisode,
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
  disposeHalo: vi.fn(), hideHalo: vi.fn(), prepareHalo: vi.fn(), showHalo: vi.fn(), syncHalo: vi.fn(),
}));

const episode: Episode = {
  number: 1,
  name: "PiP fixture",
  url: "https://anime3rb.com/episode/pip-fixture/1",
};

const originalPipEnabled = Object.getOwnPropertyDescriptor(document, "pictureInPictureEnabled");
const originalRequestPip = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, "requestPictureInPicture");
const originalAndroidBridge = Object.getOwnPropertyDescriptor(window, "Anime3rbAndroid");

function allowBrowserPiP() {
  Object.defineProperty(document, "pictureInPictureEnabled", {
    configurable: true,
    value: true,
  });
  Object.defineProperty(HTMLVideoElement.prototype, "requestPictureInPicture", {
    configurable: true,
    value: vi.fn().mockResolvedValue({} as PictureInPictureWindow),
  });
}

function renderPlayer() {
  return render(
    <Player
      url={episode.url}
      animeName="PiP fixture"
      animeImage=""
      episode={episode}
      onNext={vi.fn()}
      onProgressSaved={vi.fn()}
    />,
  );
}

afterEach(() => {
  environment.isEmbedded.mockReturnValue(false);
  if (originalPipEnabled) Object.defineProperty(document, "pictureInPictureEnabled", originalPipEnabled);
  else Reflect.deleteProperty(document, "pictureInPictureEnabled");
  if (originalRequestPip) Object.defineProperty(HTMLVideoElement.prototype, "requestPictureInPicture", originalRequestPip);
  else Reflect.deleteProperty(HTMLVideoElement.prototype, "requestPictureInPicture");
  if (originalAndroidBridge) Object.defineProperty(window, "Anime3rbAndroid", originalAndroidBridge);
  else Reflect.deleteProperty(window, "Anime3rbAndroid");
});

it("tracks enter and leave events for the active PiP session", async () => {
  allowBrowserPiP();
  const view = renderPlayer();
  const pipButton = screen.getByRole("button", { name: "Picture in picture" }) as HTMLButtonElement;
  await waitFor(() => expect(pipButton.disabled).toBe(false));

  const region = screen.getByRole("region", { name: "Video player: PiP fixture, episode 1" });
  const video = region.querySelector("video");
  expect(video).not.toBeNull();
  if (!video) return;
  const removeListener = vi.spyOn(video, "removeEventListener");

  fireEvent(video, new Event("enterpictureinpicture"));
  await waitFor(() => expect(pipButton.getAttribute("aria-pressed")).toBe("true"));

  fireEvent(video, new Event("leavepictureinpicture"));
  await waitFor(() => expect(pipButton.getAttribute("aria-pressed")).toBe("false"));

  view.unmount();
  expect(removeListener).toHaveBeenCalledWith("enterpictureinpicture", expect.any(Function));
  expect(removeListener).toHaveBeenCalledWith("leavepictureinpicture", expect.any(Function));
});

it("disables PiP with an explanation when the player is embedded", async () => {
  environment.isEmbedded.mockReturnValue(true);
  allowBrowserPiP();
  renderPlayer();

  const message = "Picture-in-picture is unavailable when the player is embedded in another page.";
  const pipButton = screen.getByRole("button", { name: "Picture in picture" }) as HTMLButtonElement;
  await waitFor(() => {
    expect(pipButton.disabled).toBe(true);
    expect(pipButton.getAttribute("title")).toBe(message);
  });
  expect(pipButton.getAttribute("aria-describedby")).toBe("player-pip-unavailable");
  expect(screen.getByText(message)).toBeTruthy();
});

it("guards the Android app WebView even if a partial PiP API is exposed", async () => {
  allowBrowserPiP();
  Object.defineProperty(window, "Anime3rbAndroid", {
    configurable: true,
    value: {
      setPlayerUiState: vi.fn(),
      setPlayerPlaybackActive: vi.fn(),
    },
  });
  renderPlayer();

  const message = "Picture-in-picture is unavailable in the Android app.";
  const pipButton = screen.getByRole("button", { name: "Picture in picture" }) as HTMLButtonElement;
  await waitFor(() => {
    expect(pipButton.disabled).toBe(true);
    expect(pipButton.getAttribute("title")).toBe(message);
  });
  expect(screen.getByText(message)).toBeTruthy();
});
