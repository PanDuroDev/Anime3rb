import { fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Episode } from "../../lib/api";
import { render, screen, userEvent, waitFor } from "../../test/test-utils";
import Player from "./Player";

const media = vi.hoisted(() => ({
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

let nativeFullscreen = false;
let domFullscreenElement: Element | null = null;

const nativeWindow = {
  isFullscreen: vi.fn<() => Promise<boolean>>(),
  setFullscreen: vi.fn<(active: boolean) => Promise<void>>(),
  onResized: vi.fn(),
};

vi.mock("../../lib/use-player-media-lifecycle", () => ({
  usePlayerMediaLifecycle: () => ({
    data: null, current: null, error: "", playbackMessage: "", failedSources: [],
    source: 0, sourceRetryKey: 0, time: 0, setTime: media.setTime, duration: 0,
    playing: false, buffering: false, buffered: 0, volume: 1, muted: false,
    toggle: media.toggle, seekBy: media.seekBy, syncVolume: media.syncVolume,
    selectSource: media.selectSource, isCurrentEpisode: media.isCurrentEpisode,
    isLoadedEpisode: media.isLoadedEpisode, updateArtworkForEpisode: media.updateArtworkForEpisode,
    hlsAudioTracks: media.hlsAudioTracks,
    selectHlsAudioTrack: media.selectHlsAudioTrack,
    hlsSubtitleTracks: media.hlsSubtitleTracks,
    selectHlsSubtitleTrack: media.selectHlsSubtitleTrack,
  }),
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
  disposeHalo: vi.fn(), hideHalo: vi.fn(), prepareHalo: vi.fn(), showHalo: vi.fn(), syncHalo: vi.fn(),
}));

const fullscreenAttribute = "data-anime3rb-player-fullscreen";
const episode: Episode = {
  number: 1,
  name: "Fullscreen fixture",
  url: "https://anime3rb.com/episode/fullscreen-fixture/1",
};

const requestFullscreenDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, "requestFullscreen");
const exitFullscreenDescriptor = Object.getOwnPropertyDescriptor(document, "exitFullscreen");
const fullscreenElementDescriptor = Object.getOwnPropertyDescriptor(document, "fullscreenElement");

beforeEach(() => {
  nativeFullscreen = false;
  domFullscreenElement = null;
  nativeWindow.isFullscreen.mockImplementation(async () => nativeFullscreen);
  nativeWindow.setFullscreen.mockImplementation(async (active) => {
    nativeFullscreen = active;
  });
  nativeWindow.onResized.mockResolvedValue(vi.fn());
  vi.mocked(getCurrentWindow).mockReturnValue(nativeWindow as never);

  Reflect.deleteProperty(Element.prototype, "requestFullscreen");
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    get: () => domFullscreenElement,
  });
  Object.defineProperty(document, "exitFullscreen", {
    configurable: true,
    value: vi.fn(async () => {
      domFullscreenElement = null;
      nativeFullscreen = false;
      document.dispatchEvent(new Event("fullscreenchange"));
    }),
  });
});

afterEach(() => {
  if (requestFullscreenDescriptor) {
    Object.defineProperty(Element.prototype, "requestFullscreen", requestFullscreenDescriptor);
  } else {
    Reflect.deleteProperty(Element.prototype, "requestFullscreen");
  }

  if (exitFullscreenDescriptor) Object.defineProperty(document, "exitFullscreen", exitFullscreenDescriptor);
  else Reflect.deleteProperty(document, "exitFullscreen");

  if (fullscreenElementDescriptor) Object.defineProperty(document, "fullscreenElement", fullscreenElementDescriptor);
  else Reflect.deleteProperty(document, "fullscreenElement");

  document.documentElement.removeAttribute(fullscreenAttribute);
  document.body.removeAttribute(fullscreenAttribute);
  document.body.style.removeProperty("overflow");
});

it("uses verified native window fullscreen only when the DOM Fullscreen API is unavailable", async () => {
  // The app navigation dialog also locks body overflow. Fullscreen must not
  // overwrite or later clear that independent inline style.
  document.body.style.overflow = "hidden";
  const user = userEvent.setup();
  const view = render(
    <Player
      url={episode.url}
      animeName="Fullscreen fixture"
      animeImage=""
      episode={episode}
      onNext={vi.fn()}
      onProgressSaved={vi.fn()}
    />,
  );

  await waitFor(() => expect(nativeWindow.isFullscreen).toHaveBeenCalled());
  await user.click(screen.getByRole("button", { name: "Fullscreen" }));

  await waitFor(() => {
    expect(nativeWindow.setFullscreen).toHaveBeenCalledWith(true);
    expect(nativeFullscreen).toBe(true);
    expect(document.documentElement.hasAttribute(fullscreenAttribute)).toBe(true);
    expect(document.body.hasAttribute(fullscreenAttribute)).toBe(true);
  });
  expect(document.body.style.overflow).toBe("hidden");

  await user.click(screen.getByRole("button", { name: "Fullscreen" }));

  await waitFor(() => {
    expect(nativeWindow.setFullscreen).toHaveBeenLastCalledWith(false);
    expect(nativeFullscreen).toBe(false);
    expect(document.documentElement.hasAttribute(fullscreenAttribute)).toBe(false);
    expect(document.body.hasAttribute(fullscreenAttribute)).toBe(false);
  });
  expect(document.body.style.overflow).toBe("hidden");

  view.unmount();
  expect(document.documentElement.hasAttribute(fullscreenAttribute)).toBe(false);
  expect(document.body.hasAttribute(fullscreenAttribute)).toBe(false);
});

it("uses the player element's real DOM fullscreen mode before the native fallback", async () => {
  const requestFullscreen = vi.fn(async function (this: HTMLElement, options?: FullscreenOptions) {
    expect(options).toEqual({ navigationUI: "hide" });
    domFullscreenElement = this;
    nativeFullscreen = true; // Mirrors Wry's native-window fullscreen handling.
    document.dispatchEvent(new Event("fullscreenchange"));
  });
  Object.defineProperty(Element.prototype, "requestFullscreen", {
    configurable: true,
    value: requestFullscreen,
  });

  const user = userEvent.setup();
  render(
    <Player
      url={episode.url}
      animeName="Fullscreen fixture"
      animeImage=""
      episode={episode}
      onNext={vi.fn()}
      onProgressSaved={vi.fn()}
    />,
  );

  await user.click(screen.getByRole("button", { name: "Fullscreen" }));

  await waitFor(() => {
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    expect(document.fullscreenElement).toBe(screen.getByRole("region", {
      name: "Video player: Fullscreen fixture, episode 1",
    }));
    expect(document.documentElement.hasAttribute(fullscreenAttribute)).toBe(true);
    expect(nativeWindow.setFullscreen).not.toHaveBeenCalled();
  });

  await user.click(screen.getByRole("button", { name: "Fullscreen" }));

  await waitFor(() => {
    expect(document.fullscreenElement).toBeNull();
    expect(document.documentElement.hasAttribute(fullscreenAttribute)).toBe(false);
    expect(nativeWindow.setFullscreen).not.toHaveBeenCalled();
  });
});


it("exits the native fullscreen fallback when Escape is pressed", async () => {
  const user = userEvent.setup();
  render(<Player url={episode.url} animeName="Fullscreen fixture" animeImage=""
    episode={episode} onNext={vi.fn()} onProgressSaved={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "Fullscreen" }));
  await waitFor(() => expect(nativeFullscreen).toBe(true));
  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() => {
    expect(nativeWindow.setFullscreen).toHaveBeenLastCalledWith(false);
    expect(nativeFullscreen).toBe(false);
    expect(document.documentElement.hasAttribute(fullscreenAttribute)).toBe(false);
  });
});

it("leaves Theater mode and restores the native window when Escape is pressed", async () => {
  const user = userEvent.setup();
  render(<Player url={episode.url} animeName="Fullscreen fixture" animeImage=""
    episode={episode} onNext={vi.fn()} onProgressSaved={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "Theater mode" }));
  await waitFor(() => {
    expect(nativeFullscreen).toBe(true);
    expect(document.documentElement.getAttribute("data-anime3rb-cinema")).toBe("true");
  });
  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() => {
    expect(nativeWindow.setFullscreen).toHaveBeenLastCalledWith(false);
    expect(nativeFullscreen).toBe(false);
    expect(document.documentElement.hasAttribute("data-anime3rb-cinema")).toBe(false);
  });
});

it("closes the player settings menu before leaving fullscreen with Escape", async () => {
  const user = userEvent.setup();
  render(<Player url={episode.url} animeName="Fullscreen fixture" animeImage=""
    episode={episode} onNext={vi.fn()} onProgressSaved={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "Fullscreen" }));
  await waitFor(() => expect(nativeFullscreen).toBe(true));
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const panel = document.getElementById("player-settings-panel") as HTMLElement;
  expect(panel.hidden).toBe(false);
  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() => expect(panel.hidden).toBe(true));
  expect(nativeFullscreen).toBe(true);
  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() => expect(nativeFullscreen).toBe(false));
});
