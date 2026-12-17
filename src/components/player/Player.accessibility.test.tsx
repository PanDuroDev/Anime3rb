import { expect, it, vi } from "vitest";
import type { Episode } from "../../lib/api";
import { render, screen, userEvent, waitFor } from "../../test/test-utils";
import Player from "./Player";

const media = vi.hoisted(() => ({
  error: "",
  setTime: vi.fn(),
  reloadEpisode: vi.fn(),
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

vi.mock("../../lib/use-player-media-lifecycle", () => ({
  usePlayerMediaLifecycle: () => ({
    data: null, current: null, error: media.error, reloadEpisode: media.reloadEpisode,
    playbackMessage: "", failedSources: [],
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
  IS_DESKTOP: false,
  readAmbientPreference: () => false,
  readDesktopHaloPreference: () => false,
  shouldGlow: () => false,
  writeAmbientPreference: vi.fn(),
  writeDesktopHaloPreference: vi.fn(),
}));
vi.mock("../../lib/halo", () => ({
  disposeHalo: vi.fn(), hideHalo: vi.fn(), prepareHalo: vi.fn(), showHalo: vi.fn(), syncHalo: vi.fn(),
}));

it("moves focus into Player settings and restores it after Escape", async () => {
  const episode: Episode = { number: 1, name: "Episode 1", url: "https://anime3rb.com/episode/focus-fixture/1" };
  const user = userEvent.setup();
  render(<Player url={episode.url} animeName="Focus Fixture" animeImage="" episode={episode} onNext={vi.fn()} onProgressSaved={vi.fn()} />);

  const trigger = screen.getByRole("button", { name: "Settings" });
  expect(screen.getByRole("region", { name: "Video player: Focus Fixture, episode 1" })).toBeTruthy();
  await user.click(trigger);
  expect(await screen.findByRole("dialog", { name: "Player settings" })).toBeTruthy();
  const cinematicSwitch = screen.getByRole("switch", { name: "Cinematic light" });
  await waitFor(() => expect(document.activeElement).toBe(cinematicSwitch));
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(trigger.getAttribute("aria-controls")).toBe("player-settings-panel");
  const dialog = screen.getByRole("dialog", { name: "Player settings" });
  expect(dialog.getAttribute("aria-modal")).toBe("true");
  const settingsButtons = Array.from(dialog.querySelectorAll<HTMLButtonElement>("button:not([disabled])"));
  settingsButtons[settingsButtons.length - 1].focus();
  await user.tab();
  expect(document.activeElement).toBe(settingsButtons[0]);

  await user.click(screen.getByRole("button", { name: "Open quality settings" }));
  const backButton = screen.getByRole("button", { name: "Back to settings" });
  await waitFor(() => expect(document.activeElement).toBe(backButton));
  expect(screen.getByRole("dialog", { name: "Quality settings" })).toBeTruthy();

  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(trigger);
});

it("offers a retry when the episode fails to load", async () => {
  media.error = "The episode request failed.";
  try {
    const episode: Episode = { number: 1, name: "Episode 1", url: "https://anime3rb.com/episode/retry-fixture/1" };
    const user = userEvent.setup();
    render(<Player url={episode.url} animeName="Retry Fixture" animeImage="" episode={episode} onNext={vi.fn()} onProgressSaved={vi.fn()} />);

    expect(screen.getByRole("alert").textContent).toContain("The episode request failed.");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(media.reloadEpisode).toHaveBeenCalledTimes(1);
  } finally {
    media.error = "";
    media.reloadEpisode.mockClear();
  }
});

it("replaces the WebView right-click menu with the app's short player menu", async () => {
  const episode: Episode = { number: 1, name: "Episode 1", url: "https://anime3rb.com/episode/menu-fixture/1" };
  const user = userEvent.setup();
  render(<Player url={episode.url} animeName="Menu Fixture" animeImage="" episode={episode} onNext={vi.fn()} onProgressSaved={vi.fn()} />);

  const player = screen.getByRole("region", { name: "Video player: Menu Fixture, episode 1" });
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 50, clientY: 60 });
  player.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);

  const menu = await screen.findByRole("menu", { name: "Player actions" });
  const labels = Array.from(menu.querySelectorAll('[role="menuitem"]')).map((item) => item.textContent);
  expect(labels).toEqual(["Play", "Mute", "Theater Mode", "Full Screen"]);

  await user.click(screen.getByRole("menuitem", { name: "Play" }));
  expect(media.toggle).toHaveBeenCalled();
  expect(screen.queryByRole("menu", { name: "Player actions" })).toBeNull();
});
