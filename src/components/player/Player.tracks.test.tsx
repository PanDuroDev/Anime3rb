import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { render, screen, userEvent, waitFor } from "../../test/test-utils";
import Player from "./Player";

const subtitleCues = [
  { start: 1, end: 2.5, text: "Hello there" },
  { start: 3, end: 4, text: "Second line" },
];

const fixtureSource = {
  label: "720p",
  res: 720,
  premium: false,
  src: "https://cdn.example.test/video.mp4",
  subtitles: [
    { id: "ar-vtt", label: "Arabic", language: "ar", url: "https://cdn.example.test/ar.vtt", format: "vtt", isDefault: true },
    { id: "en-vtt", label: "English", language: "en", url: "https://cdn.example.test/en.vtt", format: "srt" },
  ],
  audioTracks: [
    { id: "ja", label: "Japanese", language: "ja", isDefault: true },
    { id: "en-audio", label: "English audio", language: "en" },
  ],
  transcript: { label: "Episode transcript", language: "ar", cues: subtitleCues },
};

const media = vi.hoisted(() => ({
  data: null as unknown,
  current: null as unknown,
  time: 0,
  setTime: vi.fn(),
  toggle: vi.fn(),
  seekBy: vi.fn(),
  syncVolume: vi.fn(),
  selectSource: vi.fn(),
  isCurrentEpisode: vi.fn(() => true),
  isLoadedEpisode: vi.fn(() => false),
  updateArtworkForEpisode: vi.fn(),
  hlsAudioTracks: [],
  selectHlsAudioTrack: vi.fn(),
  hlsSubtitleTracks: [],
  selectHlsSubtitleTrack: vi.fn(),
}));

vi.mock("../../lib/use-player-media-lifecycle", () => ({
  usePlayerMediaLifecycle: () => ({
    data: media.data,
    current: media.current,
    error: "",
    playbackMessage: "",
    failedSources: [],
    source: 0,
    sourceRetryKey: 0,
    time: media.time,
    setTime: media.setTime,
    duration: 10,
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

vi.mock("../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/api")>();
  return {
    ...actual,
    loadSubtitleTrack: vi.fn(async () =>
      "WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nHello there\n\n00:00:03.000 --> 00:00:04.000\nSecond line"),
  };
});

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

function playerElement() {
  return (
    <Player
      url="https://anime3rb.com/episode/track-fixture/1"
      animeName="Track Fixture"
      animeImage=""
      episode={{ number: 1, name: "Episode 1", url: "https://anime3rb.com/episode/track-fixture/1" }}
      onNext={vi.fn()}
      onProgressSaved={vi.fn()}
    />
  );
}

beforeEach(() => {
  localStorage.clear();
  media.time = 0;
  media.current = fixtureSource;
  media.data = { sources: [fixtureSource], poster: "", thumbs: "", thumbnail_page: "" };
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  URL.createObjectURL = vi.fn(() => "blob:subtitle");
  URL.revokeObjectURL = vi.fn();
});

it("lists provider tracks, persists an explicit choice, and seeks from the transcript", async () => {
  const user = userEvent.setup();
  const view = render(playerElement());
  const video = view.container.querySelector("video") as HTMLVideoElement;
  Object.defineProperty(video, "audioTracks", {
    configurable: true,
    value: [
      { id: "ja", label: "Japanese", language: "ja", enabled: true },
      { id: "en-audio", label: "English audio", language: "en", enabled: false },
    ],
  });
  fireEvent.loadedMetadata(video);

  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(screen.getByRole("button", { name: "Open subtitle and audio track settings" }));

  const arabic = screen.getByRole("radio", { name: "Arabic" });
  const english = screen.getByRole("radio", { name: "English" });
  const englishAudio = screen.getByRole("radio", { name: "English audio" });
  expect(arabic.getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("radio", { name: "Japanese" }).getAttribute("aria-checked")).toBe("true");

  await user.click(english);
  await user.click(englishAudio);
  await waitFor(() => expect(english.getAttribute("aria-checked")).toBe("true"));
  expect(englishAudio.getAttribute("aria-checked")).toBe("true");
  const stored = JSON.parse(localStorage.getItem("a3:account:guest:track-preferences") ?? "{}");
  expect(stored.anime3rb).toMatchObject({
    subtitle: "external:en-vtt",
    audio: "audio:native:en-audio",
  });

  await user.click(screen.getByRole("radio", { name: "Off" }));
  await waitFor(() => expect(JSON.parse(localStorage.getItem("a3:account:guest:track-preferences") ?? "{}")
    .anime3rb.subtitle).toBe("off"));

  // An explicit Off survives a remount even when the provider advertises a default track.
  view.unmount();
  const remount = render(playerElement());
  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(screen.getByRole("button", { name: "Open subtitle and audio track settings" }));
  expect(screen.getByRole("radio", { name: "Off" }).getAttribute("aria-checked")).toBe("true");

  await user.click(screen.getByRole("button", { name: "Back to settings" }));
  await user.click(screen.getByRole("button", { name: "Open transcript" }));

  const remountedVideo = remount.container.querySelector("video") as HTMLVideoElement;
  await user.click(screen.getByRole("button", { name: /Hello there/ }));
  expect(remountedVideo.currentTime).toBe(1);
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();

  media.time = 3;
  remount.rerender(playerElement());
  await waitFor(() => expect(screen.getByRole("button", { name: /Second line/ }).getAttribute("aria-current")).toBe("true"));
});
