import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Episode } from "../lib/api";
import { render, screen, userEvent, waitFor } from "../test/test-utils";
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
}));

const nativeWindow = {
  isFullscreen: vi.fn<() => Promise<boolean>>(),
  setFullscreen: vi.fn<(active: boolean) => Promise<void>>(),
  onResized: vi.fn(),
};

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
  IS_DESKTOP: true,
  readAmbientPreference: () => false,
  shouldGlow: () => false,
  writeAmbientPreference: vi.fn(),
}));
vi.mock("../lib/halo", () => ({
  disposeHalo: vi.fn(), hideHalo: vi.fn(), prepareHalo: vi.fn(), showHalo: vi.fn(), syncHalo: vi.fn(),
}));

const fullscreenAttribute = "data-anime3rb-player-fullscreen";
const episode: Episode = {
  number: 1,
  name: "Fullscreen fixture",
  url: "https://anime3rb.com/episode/fullscreen-fixture/1",
};

beforeEach(() => {
  nativeWindow.isFullscreen.mockResolvedValue(false);
  nativeWindow.setFullscreen.mockResolvedValue(undefined);
  nativeWindow.onResized.mockResolvedValue(vi.fn());
  vi.mocked(getCurrentWindow).mockReturnValue(nativeWindow as never);
});

afterEach(() => {
  document.documentElement.removeAttribute(fullscreenAttribute);
  document.body.removeAttribute(fullscreenAttribute);
  document.body.style.removeProperty("overflow");
});

it("locks the document scroll roots for native fullscreen and preserves other overflow locks", async () => {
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
    expect(document.documentElement.hasAttribute(fullscreenAttribute)).toBe(true);
    expect(document.body.hasAttribute(fullscreenAttribute)).toBe(true);
  });
  expect(document.body.style.overflow).toBe("hidden");

  nativeWindow.isFullscreen.mockResolvedValue(true);
  await user.click(screen.getByRole("button", { name: "Fullscreen" }));

  await waitFor(() => {
    expect(nativeWindow.setFullscreen).toHaveBeenLastCalledWith(false);
    expect(document.documentElement.hasAttribute(fullscreenAttribute)).toBe(false);
    expect(document.body.hasAttribute(fullscreenAttribute)).toBe(false);
  });
  expect(document.body.style.overflow).toBe("hidden");

  view.unmount();
  expect(document.documentElement.hasAttribute(fullscreenAttribute)).toBe(false);
  expect(document.body.hasAttribute(fullscreenAttribute)).toBe(false);
});
