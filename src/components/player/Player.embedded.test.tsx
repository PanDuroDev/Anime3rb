import { act } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { Episode, Source } from "../../lib/api";
import { writeAutoNextPreference } from "../../lib/auto-next";
import { render, screen } from "../../test/test-utils";
import type { EmbeddedPlayer } from "./EmbeddedPlayer";
import Player from "./Player";

type EmbedProps = ComponentProps<typeof EmbeddedPlayer>;

const embed = (host: string, id: string): Source => ({
  label: host,
  res: null,
  premium: false,
  src: `https://${host}/embed/${id}`,
  providerId: "topcinema",
  serverId: host,
  serverName: host,
  target: { type: "embed", provider: "filehost", url: `https://${host}/embed/${id}` },
});

const media = vi.hoisted(() => ({
  sources: [] as Source[],
  source: 0,
  reportExternalFailure: vi.fn(),
  reportExternalPlaybackState: vi.fn(),
  embed: null as EmbedProps | null,
}));

vi.mock("./EmbeddedPlayer", () => ({
  EmbeddedPlayer: (props: EmbedProps) => {
    media.embed = props;
    return <div data-testid="embedded-player" />;
  },
}));

vi.mock("../../lib/use-player-media-lifecycle", () => ({
  usePlayerMediaLifecycle: () => ({
    data: { sources: media.sources, poster: "", thumbs: "", thumbnail_page: "" },
    current: media.sources[media.source],
    inAppYouTube: false,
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
    selectSource: vi.fn(),
    isCurrentEpisode: vi.fn(() => true),
    isLoadedEpisode: vi.fn(() => true),
    updateArtworkForEpisode: vi.fn(),
    reportExternalProgress: vi.fn(),
    reportExternalPlaybackState: media.reportExternalPlaybackState,
    reportExternalFailure: media.reportExternalFailure,
    hlsAudioTracks: [],
    selectHlsAudioTrack: vi.fn(),
    hlsSubtitleTracks: [],
    selectHlsSubtitleTrack: vi.fn(),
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
  disposeHalo: vi.fn(),
  hideHalo: vi.fn(),
  prepareHalo: vi.fn(),
  showHalo: vi.fn(),
  syncHalo: vi.fn(),
}));

const first: Episode = { number: 1, name: "Episode 1", url: "https://anime3rb.com/episode/embedded-fixture/1" };
const second: Episode = { number: 2, name: "Episode 2", url: "https://anime3rb.com/episode/embedded-fixture/2" };

function player(active: Episode, onNext: (item: Episode) => void, next?: Episode) {
  return (
    <Player
      url={active.url}
      animeName="Embedded Fixture"
      animeImage=""
      episode={active}
      next={next}
      onNext={onNext}
      onProgressSaved={vi.fn()}
    />
  );
}

const say = (state: "playing" | "paused" | "ended") => act(() => media.embed?.onPlaybackStateChange?.(state));

beforeEach(() => {
  localStorage.clear();
  media.sources = [embed("topcinema.media", "a"), embed("vidmoly.net", "b")];
  media.source = 0;
  media.embed = null;
  media.reportExternalFailure.mockClear();
  media.reportExternalPlaybackState.mockClear();
});

it("goes on after an embedded episode is watched to the end a second time", () => {
  writeAutoNextPreference(true);
  const onNext = vi.fn();
  render(player(first, onNext, second));

  say("ended");
  say("ended");
  expect(onNext).toHaveBeenCalledTimes(1);

  // Played again from the other site's controls.
  say("playing");
  say("ended");
  expect(onNext).toHaveBeenCalledTimes(2);
});

it("goes on again for an episode that is left and come back to", () => {
  writeAutoNextPreference(true);
  const onNext = vi.fn();
  const view = render(player(first, onNext, second));
  say("ended");
  expect(onNext).toHaveBeenCalledTimes(1);

  // Episode 2 is left before its end, and episode 1 played to the end again,
  // without a play event the embed may have sent before it was listened to.
  view.rerender(player(second, onNext));
  view.rerender(player(first, onNext, second));
  say("ended");
  expect(onNext).toHaveBeenCalledTimes(2);
});

it("hands an embed's failure to the source fallback for the server it belongs to", () => {
  media.source = 1;
  render(player(first, vi.fn()));
  act(() => media.embed?.onFailed?.());
  expect(media.reportExternalFailure).toHaveBeenCalledWith(1);
});

it("opens the server list from a failed embed", async () => {
  render(player(first, vi.fn()));
  expect(media.embed?.onChooseServer).toBeTypeOf("function");
  act(() => media.embed?.onChooseServer?.());
  expect(await screen.findByRole("dialog", { name: "Server settings" })).toBeTruthy();
});

it("offers no other server when there is only one", () => {
  media.sources = [embed("topcinema.media", "a")];
  render(player(first, vi.fn()));
  expect(media.embed?.onChooseServer).toBeUndefined();
});
