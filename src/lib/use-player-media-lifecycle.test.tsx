import { useRef } from "react";
import { fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { episode, progressEntryFor, progressFor, saveProgress } from "./api";
import { act, render, screen, waitFor } from "../test/test-utils";
import { buildPlayerHlsLevels, isStreamProtocolUrl, usePlayerMediaLifecycle } from "./use-player-media-lifecycle";
import { armEpisodeAutoplay } from "./episode-autoplay";
import { readPreferredPlaybackServer } from "./source-servers";

vi.mock("./api", () => ({
  episode: vi.fn(),
  progressEntryFor: vi.fn(() => undefined),
  progressFor: vi.fn(() => 0),
  saveProgress: vi.fn(),
}));

const sourceA = "https://cdn.example.test/episode-720.mp4";
const sourceB = "https://cdn.example.test/episode-360.mp4";
const noopProgressSaved = () => {};

function Harness({
  url = "https://anime3rb.com/episode/example/1",
}: {
  url?: string;
}) {
  const video = useRef<HTMLVideoElement | null>(null);
  const media = usePlayerMediaLifecycle({
    video,
    url,
    animeName: "Example",
    animeImage: "https://images.example.test/poster.webp",
    episodeNumber: 1,
    onProgressSaved: noopProgressSaved,
  });

  return (
    <>
      <video
        key={url + ":" + media.source + ":" + media.sourceRetryKey}
        ref={video}
        data-testid="player-video"
      />
      <button type="button" onClick={() => media.selectSource(1)}>Switch source</button>
      <button type="button" onClick={() => media.selectSource(0)}>Switch back</button>
      <output data-testid="selected-source">{media.current?.src ?? ""}</output>
      <output data-testid="load-error">{media.error}</output>
      <output data-testid="current-time">{media.time}</output>
      <button type="button" onClick={() => media.reportExternalProgress(15, 100)}>Report embedded progress</button>
      <button type="button" onClick={() => media.reportExternalProgress(5, 100)}>Seek embedded backward</button>
      <button type="button" onClick={() => media.reportExternalProgress(25, 100, true, "https://anime3rb.com/episode/example/1")}>Flush previous episode</button>
      <button type="button" onClick={() => media.seekBy(10)}>Seek forward</button>
      <button type="button" onClick={() => media.reportExternalFailure(media.source)}>Embed failed</button>

      <output data-testid="failed-sources">{media.failedSources.join(",")}</output>
    </>
  );
}

function setMediaValue<K extends keyof HTMLMediaElement>(
  node: HTMLMediaElement,
  key: K,
  value: HTMLMediaElement[K],
) {
  Object.defineProperty(node, key, { configurable: true, writable: true, value });
}

beforeEach(() => {
  vi.mocked(episode).mockResolvedValue({
    sources: [
      { label: "720p", res: 720, premium: false, src: sourceA },
      { label: "360p", res: 360, premium: false, src: sourceB },
    ],
    poster: "",
    thumbs: "",
    thumbnail_page: "",
  });
  vi.mocked(progressEntryFor).mockReturnValue(undefined);
  vi.mocked(progressFor).mockReturnValue(0);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
    setMediaValue(this, "paused", true);
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    setMediaValue(this, "paused", false);
    return Promise.resolve();
  });
  Object.defineProperty(HTMLMediaElement.prototype, "currentSrc", {
    configurable: true,
    get() {
      return (this as HTMLMediaElement).src;
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

function ServerPreferenceHarness({ url = "https://anime3rb.com/episode/example/1" }: { url?: string }) {
  const video = useRef<HTMLVideoElement | null>(null);
  const media = usePlayerMediaLifecycle({
    video,
    url,
    providerId: "anime3rb",
    progressIdentity: {
      providerId: "anime3rb",
      mediaId: "anime3rb:example",
      mediaUrl: "https://anime3rb.com/titles/example",
    },
    animeName: "Example",
    animeImage: "",
    episodeNumber: url.endsWith("/2") ? 2 : 1,
    onProgressSaved: noopProgressSaved,
  });
  return (
    <>
      <video key={url + ":" + media.source + ":" + media.sourceRetryKey} ref={video} data-testid="server-player-video" />
      <button type="button" onClick={() => media.selectSource(1)}>Choose second server</button>
      <output data-testid="server-selected-source">{media.current?.src ?? ""}</output>
    </>
  );
}

it("labels same-height HLS variants separately without losing their source indices", () => {
  const levels = buildPlayerHlsLevels([
    { height: 720, bitrate: 2_800_000 },
    { height: 720, bitrate: 1_400_000 },
    { height: 1080, bitrate: 4_500_000 },
    { height: 720, bitrate: 2_800_000 },
  ]);

  expect(levels.map((level) => level.index)).toEqual([0, 1, 2, 3]);
  expect(levels.map((level) => level.label)).toEqual([
    "720p · 2.8 Mbps",
    "720p · 1.4 Mbps",
    "1080p",
    "720p · 2.8 Mbps · Variant 4",
  ]);
  expect(new Set(levels.map((level) => level.label)).size).toBe(levels.length);
});

it("shows a friendly episode-load error instead of a raw backend error", async () => {
  vi.mocked(episode).mockRejectedValueOnce(new Error("internal Rust failure detail"));

  render(<Harness />);

  await waitFor(() => {
    expect(screen.getByTestId("load-error").textContent)
      .toBe("Could not load this episode. Check your connection and try again.");
  });
  expect(screen.queryByText("internal Rust failure detail")).toBeNull();
});

it("persists the chosen provider server across episodes before applying quality fallback", async () => {
  localStorage.clear();
  const firstEpisode = "https://anime3rb.com/episode/example/1";
  const nextEpisode = "https://anime3rb.com/episode/example/2";
  const firstServer = "https://cdn-a.example.test/episode-1.mp4";
  const secondServer = "https://cdn-b.example.test/episode-1.mp4";
  const nextFirstServer = "https://cdn-a.example.test/episode-2.mp4";
  const nextSecondServer = "https://cdn-b.example.test/episode-2.mp4";

  vi.mocked(episode).mockImplementation((requestedUrl) => Promise.resolve({
    sources: requestedUrl === nextEpisode
      ? [
          { label: "1080p", res: 1080, premium: false, src: nextFirstServer, providerId: "anime3rb", serverId: "cdn-a.example.test", serverName: "CDN A" },
          { label: "360p", res: 360, premium: false, src: nextSecondServer, providerId: "anime3rb", serverId: "cdn-b.example.test", serverName: "CDN B" },
        ]
      : [
          { label: "1080p", res: 1080, premium: false, src: firstServer, providerId: "anime3rb", serverId: "cdn-a.example.test", serverName: "CDN A" },
          { label: "720p", res: 720, premium: false, src: secondServer, providerId: "anime3rb", serverId: "cdn-b.example.test", serverName: "CDN B" },
        ],
    poster: "",
    thumbs: "",
    thumbnail_page: "",
  }));

  const view = render(<ServerPreferenceHarness url={firstEpisode} />);
  await waitFor(() => expect(screen.getByTestId("server-selected-source").textContent).toBe(firstServer));
  fireEvent.click(screen.getByRole("button", { name: "Choose second server" }));
  await waitFor(() => expect(screen.getByTestId("server-selected-source").textContent).toBe(secondServer));
  expect(readPreferredPlaybackServer("anime3rb", "anime3rb:example")).toBe("cdn-b.example.test");

  view.rerender(<ServerPreferenceHarness url={nextEpisode} />);
  await waitFor(() => expect(screen.getByTestId("server-selected-source").textContent).toBe(nextSecondServer));
  view.unmount();
});

it("loads a proxied direct file through the stream protocol", async () => {
  const file = "https://cdn9.cdn.makeup/d/abc/video.mp4";
  vi.mocked(episode).mockResolvedValueOnce({
    sources: [{
      label: "MySeed 1080p",
      res: 1080,
      premium: false,
      src: file,
      mime: "video/mp4",
      proxied: true,
      target: { type: "direct", url: file },
    }],
    poster: "",
    thumbs: "",
    thumbnail_page: "",
  });
  render(<Harness url="https://myseed.tv/movie-x/" />);

  const video = screen.getByTestId("player-video") as HTMLVideoElement;
  await waitFor(() => expect(video.src).toBe(`http://stream.localhost/${encodeURIComponent(file)}`));
});

it("reopens a dropped proxied file at the same position before trying another server", async () => {
  const file = "https://cdn9.cdn.makeup/d/abc/video.mp4";
  const backup = "https://vidara.example/hls/master.m3u8";
  vi.mocked(episode).mockResolvedValueOnce({
    sources: [
      { label: "MySeed 1080p", res: 1080, premium: false, src: file, mime: "video/mp4", proxied: true, target: { type: "direct", url: file } },
      { label: "Backup", res: 720, premium: false, src: backup, mime: "application/vnd.apple.mpegurl", target: { type: "direct", url: backup } },
    ],
    poster: "",
    thumbs: "",
    thumbnail_page: "",
  });
  render(<Harness url="https://myseed.tv/movie-y/" />);
  const video = screen.getByTestId("player-video") as HTMLVideoElement;
  const streamed = `http://stream.localhost/${encodeURIComponent(file)}`;
  await waitFor(() => expect(video.src).toBe(streamed));
  await act(async () => {});
  const load = vi.spyOn(video, "load");
  const networkError = { code: 2, message: "" } as MediaError;
  Object.defineProperty(video, "error", { configurable: true, get: () => networkError });

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const before = load.mock.calls.length;
    fireEvent.error(video);
    expect(video.src).toBe(streamed);
    expect(load.mock.calls.length).toBeGreaterThan(before);
    expect(screen.getByTestId("selected-source").textContent).toBe(file);
  }
  expect(screen.getByTestId("selected-source").textContent).toBe(file);
  // The fourth drop gives up on this server.
  fireEvent.error(video);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(backup));
});

it("recognises stream protocol URLs on every platform", () => {
  expect(isStreamProtocolUrl("http://stream.localhost/https%3A%2F%2Fa")).toBe(true);
  expect(isStreamProtocolUrl("stream://localhost/https%3A%2F%2Fa")).toBe(true);
  expect(isStreamProtocolUrl("https://cdn.example/video.mp4")).toBe(false);
  expect(isStreamProtocolUrl(null)).toBe(false);
});

it("tracks embedded progress without loading the iframe URL as a video or marking it failed", async () => {
  const embedUrl = "https://topcinema.media/embed/film/1";
  vi.mocked(episode).mockResolvedValueOnce({
    sources: [{
      label: "TopCinema",
      res: null,
      premium: false,
      src: embedUrl,
      target: { type: "embed", provider: "filehost", url: embedUrl },
    }],
    poster: "",
    thumbs: "",
    thumbnail_page: "",
  });

  render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(embedUrl));
  // Let the embed lifecycle effect settle before reporting, so its time reset
  // cannot land after the progress report.
  await act(async () => {});
  const video = screen.getByTestId("player-video") as HTMLVideoElement;
  expect(video.src).toBe("");
  fireEvent.error(video);
  expect(screen.getByTestId("failed-sources").textContent).toBe("");

  fireEvent.click(screen.getByRole("button", { name: "Report embedded progress" }));
  await waitFor(() => expect(screen.getByTestId("current-time").textContent).toBe("15"));
  expect(vi.mocked(saveProgress)).toHaveBeenCalledWith(expect.objectContaining({
    url: "https://anime3rb.com/episode/example/1",
    time: 15,
    duration: 100,
  }), "guest");
  expect(screen.getByTestId("failed-sources").textContent).toBe("");
});

it("moves from a failed embedded server to the next one, as for a direct source", async () => {
  const embedUrl = "https://topcinema.media/embed/film/1";
  const nextUrl = "https://vidmoly.net/embed/film/1";
  vi.mocked(episode).mockResolvedValueOnce({
    sources: [
      {
        label: "TopCinema",
        res: null,
        premium: false,
        src: embedUrl,
        target: { type: "embed", provider: "filehost", url: embedUrl },
      },
      {
        label: "Vidmoly",
        res: null,
        premium: false,
        src: nextUrl,
        target: { type: "embed", provider: "filehost", url: nextUrl },
      },
    ],
    poster: "",
    thumbs: "",
    thumbnail_page: "",
  });

  render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(embedUrl));
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Embed failed" }));
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(nextUrl));
  expect(screen.getByTestId("failed-sources").textContent).toBe("0");
});

it("persists a backward embedded seek immediately instead of waiting for the next checkpoint", async () => {
  const embedUrl = "https://topcinema.media/embed/film/1";
  vi.mocked(episode).mockResolvedValueOnce({
    sources: [{
      label: "TopCinema",
      res: null,
      premium: false,
      src: embedUrl,
      target: { type: "embed", provider: "filehost", url: embedUrl },
    }],
    poster: "",
    thumbs: "",
    thumbnail_page: "",
  });

  render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(embedUrl));

  fireEvent.click(screen.getByRole("button", { name: "Report embedded progress" }));
  await waitFor(() => expect(vi.mocked(saveProgress)).toHaveBeenLastCalledWith(expect.objectContaining({
    time: 15,
    duration: 100,
  }), "guest"));

  fireEvent.click(screen.getByRole("button", { name: "Seek embedded backward" }));
  await waitFor(() => expect(vi.mocked(saveProgress)).toHaveBeenLastCalledWith(expect.objectContaining({
    time: 5,
    duration: 100,
  }), "guest"));
});

it("flushes an outgoing episode's embedded checkpoint under its own URL", async () => {
  const embedUrl = "https://topcinema.media/embed/film/1";
  vi.mocked(episode).mockResolvedValueOnce({
    sources: [{
      label: "TopCinema",
      res: null,
      premium: false,
      src: embedUrl,
      target: { type: "embed", provider: "filehost", url: embedUrl },
    }],
    poster: "",
    thumbs: "",
    thumbnail_page: "",
  });

  const view = render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(embedUrl));

  view.rerender(<Harness url="https://anime3rb.com/episode/example/2" />);

  fireEvent.click(screen.getByRole("button", { name: "Flush previous episode" }));
  await waitFor(() => expect(vi.mocked(saveProgress)).toHaveBeenLastCalledWith(expect.objectContaining({
    url: "https://anime3rb.com/episode/example/1",
    time: 25,
    duration: 100,
  }), "guest"));
});

it("saves the final direct-media position when the player unmounts", async () => {
  const view = render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceA));

  const video = screen.getByTestId("player-video") as HTMLVideoElement;
  await waitFor(() => expect(video.src).toBe(sourceA));
  setMediaValue(video, "readyState", HTMLMediaElement.HAVE_METADATA);
  setMediaValue(video, "duration", 100);
  setMediaValue(video, "currentTime", 42);

  view.unmount();

  expect(vi.mocked(saveProgress)).toHaveBeenLastCalledWith(expect.objectContaining({
    url: "https://anime3rb.com/episode/example/1",
    time: 42,
    duration: 100,
  }), "guest");
});

it("resumes an automatically completed episode when it is manually marked unwatched", async () => {
  vi.mocked(progressFor).mockReturnValue(920);
  vi.mocked(progressEntryFor).mockReturnValue({
    url: "https://anime3rb.com/episode/example/1",
    name: "Episode 1",
    anime: "Example",
    image: "",
    time: 920,
    duration: 1000,
    at: 1,
    manualWatched: false,
  });

  render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceA));
  const video = screen.getByTestId("player-video") as HTMLVideoElement;
  setMediaValue(video, "duration", 1000);
  setMediaValue(video, "currentTime", 0);
  expect(video.duration).toBe(1000);
  expect(video.currentTime).toBe(0);

  // Wait until the source guard can identify this as the active media resource.
  // The selected-source output updates during render, before the media effect
  // necessarily assigns src/currentSrc to the video element.
  await waitFor(() => {
    expect(video.src).toBe(sourceA);
    expect(video.currentSrc).toBe(sourceA);
  });

  fireEvent.loadedMetadata(video);

  await waitFor(() => {
    expect(progressEntryFor).toHaveBeenCalledWith("https://anime3rb.com/episode/example/1", undefined);
  });
  expect(vi.mocked(progressEntryFor)).toHaveLastReturnedWith(expect.objectContaining({
    time: 920,
    duration: 1000,
    manualWatched: false,
  }));
  await waitFor(() => expect(video.currentTime).toBe(920));
});

it("does not resume an episode explicitly marked watched", async () => {
  vi.mocked(progressFor).mockReturnValue(920);
  vi.mocked(progressEntryFor).mockReturnValue({
    url: "https://anime3rb.com/episode/example/1",
    name: "Episode 1",
    anime: "Example",
    image: "",
    time: 920,
    duration: 1000,
    at: 1,
    manualWatched: true,
  });

  render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceA));
  const video = screen.getByTestId("player-video") as HTMLVideoElement;
  setMediaValue(video, "duration", 1000);
  setMediaValue(video, "currentTime", 0);
  fireEvent.loadedMetadata(video);

  await waitFor(() => expect(video.currentTime).toBe(0));
});

it("replaces the source while preserving the active position and detaching old listeners", async () => {
  const view = render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceA));

  const oldVideo = screen.getByTestId("player-video") as HTMLVideoElement;
  setMediaValue(oldVideo, "readyState", HTMLMediaElement.HAVE_METADATA);
  setMediaValue(oldVideo, "currentTime", 42);
  setMediaValue(oldVideo, "paused", false);
  const removeListener = vi.spyOn(oldVideo, "removeEventListener");

  fireEvent.click(screen.getByRole("button", { name: "Switch source" }));

  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceB));
  const newVideo = screen.getByTestId("player-video") as HTMLVideoElement;
  expect(newVideo).not.toBe(oldVideo);
  expect(newVideo.src).toBe(sourceB);
  setMediaValue(newVideo, "currentTime", 0);
  fireEvent.loadedMetadata(newVideo);
  await waitFor(() => expect(newVideo.currentTime).toBe(42));

  fireEvent.error(oldVideo);
  expect(screen.getByTestId("failed-sources").textContent).toBe("");
  expect(vi.mocked(saveProgress)).not.toHaveBeenCalled();
  expect(removeListener).toHaveBeenCalledWith("timeupdate", expect.any(Function));

  view.unmount();
});

it("removes a pending resume listener from the outgoing node during a rapid source switch", async () => {
  const view = render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceA));

  const firstVideo = screen.getByTestId("player-video") as HTMLVideoElement;
  setMediaValue(firstVideo, "currentTime", 27);
  setMediaValue(firstVideo, "paused", false);
  fireEvent.click(screen.getByRole("button", { name: "Switch source" }));

  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceB));
  const outgoingVideo = screen.getByTestId("player-video") as HTMLVideoElement;
  const removeListener = vi.spyOn(outgoingVideo, "removeEventListener");

  // Switch again before loadedmetadata can consume the pending resume callback.
  fireEvent.click(screen.getByRole("button", { name: "Switch back" }));

  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceA));
  expect(removeListener).toHaveBeenCalledWith("loadedmetadata", expect.any(Function));

  view.unmount();
});

it("falls back from a fatal active-source error without accepting a stale old-source error", async () => {
  const view = render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceA));

  const oldVideo = screen.getByTestId("player-video") as HTMLVideoElement;
  await waitFor(() => {
    expect(oldVideo.src).toBe(sourceA);
    expect(oldVideo.currentSrc).toBe(sourceA);
  });
  setMediaValue(oldVideo, "error", { code: 4, message: "decode failure" } as MediaError);
  fireEvent.error(oldVideo);

  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceB));
  expect(screen.getByTestId("failed-sources").textContent).toBe("0");

  fireEvent.error(oldVideo);
  expect(screen.getByTestId("selected-source").textContent).toBe(sourceB);
  expect(screen.getByTestId("failed-sources").textContent).toBe("0");

  view.unmount();
});

it("refreshes an expired signed source and retries the same quality", async () => {
  const old1080 = "https://video.example.test/episode-1080.mp4?token=old&expires=1";
  const old720 = "https://video.example.test/episode-720.mp4?token=old&expires=1";
  const new1080 = "https://video.example.test/episode-1080.mp4?token=new&expires=2";
  const new720 = "https://video.example.test/episode-720.mp4?token=new&expires=2";
  vi.mocked(episode)
    .mockResolvedValueOnce({
      sources: [
        { label: "1080p", res: 1080, premium: false, src: old1080 },
        { label: "720p", res: 720, premium: false, src: old720 },
      ],
      poster: "",
      thumbs: "",
      thumbnail_page: "",
    })
    .mockResolvedValueOnce({
      sources: [
        { label: "1080p", res: 1080, premium: false, src: new1080 },
        { label: "720p", res: 720, premium: false, src: new720 },
      ],
      poster: "",
      thumbs: "",
      thumbnail_page: "",
    });

  const view = render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(old1080));
  fireEvent.click(screen.getByRole("button", { name: "Switch source" }));
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(old720));

  const video = screen.getByTestId("player-video") as HTMLVideoElement;
  setMediaValue(video, "error", { code: 4, message: "" } as MediaError);
  fireEvent.error(video);

  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(new720));
  expect(vi.mocked(episode)).toHaveBeenCalledTimes(2);
  expect(screen.getByTestId("failed-sources").textContent).toBe("");
  view.unmount();
});

it("does not seek before the media duration is known", async () => {
  const view = render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceA));
  const video = screen.getByTestId("player-video") as HTMLVideoElement;
  setMediaValue(video, "currentTime", 25);
  setMediaValue(video, "duration", 0);

  fireEvent.click(screen.getByRole("button", { name: "Seek forward" }));
  expect(video.currentTime).toBe(25);

  setMediaValue(video, "duration", 100);
  fireEvent.click(screen.getByRole("button", { name: "Seek forward" }));
  expect(video.currentTime).toBe(35);
  view.unmount();
});

it("pauses native playback when the document becomes hidden", async () => {
  const view = render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceA));
  const video = screen.getByTestId("player-video") as HTMLVideoElement;
  setMediaValue(video, "duration", 100);
  setMediaValue(video, "currentTime", 30);
  setMediaValue(video, "paused", false);

  Object.defineProperty(document, "hidden", { configurable: true, value: true });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  delete (document as { hidden?: unknown }).hidden;

  expect(video.paused).toBe(true);
  view.unmount();
});

it("autoplays the next episode when navigation requests it", async () => {
  const firstEpisode = "https://anime3rb.com/episode/example/1";
  const nextEpisode = "https://anime3rb.com/episode/example/2";
  // The next episode needs its own file: with the same URL the wait below
  // could pass on the previous episode's state before the next one loads.
  const nextSource = "https://cdn.example.test/episode-2-720.mp4";
  vi.mocked(episode).mockImplementation((requestedUrl) => Promise.resolve({
    sources: [{ label: "720p", res: 720, premium: false, src: requestedUrl === nextEpisode ? nextSource : sourceA }],
    poster: "",
    thumbs: "",
    thumbnail_page: "",
  }));
  const view = render(<Harness url={firstEpisode} />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceA));
  vi.mocked(HTMLMediaElement.prototype.play).mockClear();

  armEpisodeAutoplay(nextEpisode);
  view.rerender(<Harness url={nextEpisode} />);

  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(nextSource));
  const video = screen.getByTestId("player-video") as HTMLVideoElement;
  await waitFor(() => expect(video.src).toBe(nextSource));
  fireEvent.loadedMetadata(video);
  await waitFor(() => expect(video.paused).toBe(false));
  view.unmount();
});

it("does not attach the previous episode source while the next episode is loading", async () => {
  const nextEpisodeUrl = "https://anime3rb.com/episode/example/2";
  const nextEpisodeSource = "https://cdn.example.test/episode-2-720.mp4";
  const pendingNextEpisode: { resolve?: (value: Awaited<ReturnType<typeof episode>>) => void } = {};

  vi.mocked(episode).mockImplementation((requestedUrl) => {
    if (requestedUrl === nextEpisodeUrl) {
      return new Promise((resolve) => {
        pendingNextEpisode.resolve = resolve;
      });
    }
    return Promise.resolve({
      sources: [
        { label: "720p", res: 720, premium: false, src: sourceA },
        { label: "360p", res: 360, premium: false, src: sourceB },
      ],
      poster: "",
      thumbs: "",
      thumbnail_page: "",
    });
  });

  const view = render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceA));
  const oldVideo = screen.getByTestId("player-video");

  view.rerender(<Harness url={nextEpisodeUrl} />);
  await waitFor(() => expect(screen.getByTestId("player-video")).not.toBe(oldVideo));

  const nextVideo = screen.getByTestId("player-video") as HTMLVideoElement;
  expect(nextVideo.hasAttribute("src")).toBe(false);

  pendingNextEpisode.resolve?.({
    sources: [{ label: "720p", res: 720, premium: false, src: nextEpisodeSource }],
    poster: "",
    thumbs: "",
    thumbnail_page: "",
  });

  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(nextEpisodeSource));
  await waitFor(() => expect(nextVideo.src).toBe(nextEpisodeSource));

  view.unmount();
});

it("cleans up the active media listeners and stalled timer on unmount", async () => {
  const view = render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceA));

  const video = screen.getByTestId("player-video") as HTMLVideoElement;
  // The stall timer only arms once the source is attached to the element, so
  // wait for that effect instead of racing it.
  await waitFor(() => expect(video.src).toBe(sourceA));
  const removeListener = vi.spyOn(video, "removeEventListener");
  vi.useFakeTimers();
  setMediaValue(video, "paused", false);
  fireEvent.play(video);
  fireEvent.waiting(video);

  expect(vi.getTimerCount()).toBe(1);
  view.unmount();

  expect(removeListener).toHaveBeenCalledWith("timeupdate", expect.any(Function));
  expect(vi.getTimerCount()).toBe(0);
});

function EpisodeIdentityHarness({ url }: { url: string }) {
  const video = useRef<HTMLVideoElement | null>(null);
  const number = Number(url.split("/").pop());
  const media = usePlayerMediaLifecycle({
    video,
    url,
    animeName: "Example",
    animeImage: "",
    episodeNumber: number,
    progressIdentity: {
      providerId: "anime3rb",
      mediaId: "anime3rb:example",
      playbackItemId: "anime3rb:example:episode:" + number,
      mediaUrl: "https://anime3rb.com/titles/example",
    },
    onProgressSaved: noopProgressSaved,
  });
  return (
    <>
      <video key={url + ":" + media.source} ref={video} data-testid="identity-video" />
      <output data-testid="identity-source">{media.current?.src ?? ""}</output>
    </>
  );
}

it("saves the outgoing episode's position under its own identity, not the next episode's", async () => {
  const first = "https://anime3rb.com/episode/example/1";
  const second = "https://anime3rb.com/episode/example/2";
  const view = render(<EpisodeIdentityHarness url={first} />);
  const video = await waitFor(() => {
    const node = screen.getByTestId("identity-video") as HTMLVideoElement;
    expect(node.src).toBe(sourceA);
    return node;
  });
  setMediaValue(video, "readyState", HTMLMediaElement.HAVE_METADATA);
  setMediaValue(video, "duration", 1400);
  setMediaValue(video, "currentTime", 600);
  vi.mocked(saveProgress).mockClear();

  view.rerender(<EpisodeIdentityHarness url={second} />);

  const outgoing = vi.mocked(saveProgress).mock.calls
    .map(([entry]) => entry)
    .filter((entry) => entry.time === 600);
  expect(outgoing.length).toBeGreaterThan(0);
  for (const entry of outgoing) {
    expect(entry).toEqual(expect.objectContaining({
      url: first,
      name: "Episode 1",
      playbackItemId: "anime3rb:example:episode:1",
    }));
  }
});

it("keeps the resume position when a fallback source fails before its metadata loads", async () => {
  render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceA));
  const first = screen.getByTestId("player-video") as HTMLVideoElement;
  setMediaValue(first, "readyState", HTMLMediaElement.HAVE_METADATA);
  setMediaValue(first, "duration", 1400);
  setMediaValue(first, "currentTime", 720);

  // Switch to B, then back to A before B ever loads.
  fireEvent.click(screen.getByRole("button", { name: "Switch source" }));
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceB));
  fireEvent.click(screen.getByRole("button", { name: "Switch back" }));
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceA));

  const last = screen.getByTestId("player-video") as HTMLVideoElement;
  setMediaValue(last, "currentTime", 0);
  fireEvent.loadedMetadata(last);
  await waitFor(() => expect(last.currentTime).toBe(720));
});

function VolumeHarness({ url }: { url: string }) {
  const video = useRef<HTMLVideoElement | null>(null);
  usePlayerMediaLifecycle({
    video,
    url,
    animeName: "Example",
    animeImage: "",
    episodeNumber: 1,
    onProgressSaved: noopProgressSaved,
  });
  return <video key={url} ref={video} data-testid="volume-video" />;
}

it("applies the saved volume to the new video element of the next episode", async () => {
  localStorage.setItem("a3:account:guest:volume", "0.3");
  const view = render(<VolumeHarness url="https://anime3rb.com/episode/example/1" />);
  await waitFor(() => expect((screen.getByTestId("volume-video") as HTMLVideoElement).volume).toBe(0.3));

  view.rerender(<VolumeHarness url="https://anime3rb.com/episode/example/2" />);
  await waitFor(() => expect((screen.getByTestId("volume-video") as HTMLVideoElement).volume).toBe(0.3));
  localStorage.removeItem("a3:account:guest:volume");
});

it("continues from the embedded server's position when switching back to a direct server", async () => {
  const embedUrl = "https://topcinema.media/embed/film/1";
  vi.mocked(episode).mockResolvedValueOnce({
    sources: [
      { label: "TopCinema", res: null, premium: false, src: embedUrl, target: { type: "embed", provider: "filehost", url: embedUrl } },
      { label: "720p", res: 720, premium: false, src: sourceA },
    ],
    poster: "",
    thumbs: "",
    thumbnail_page: "",
  });

  render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).not.toBe(""));
  fireEvent.click(screen.getByRole("button", { name: "Switch back" }));
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(embedUrl));
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Report embedded progress" }));
  await waitFor(() => expect(screen.getByTestId("current-time").textContent).toBe("15"));

  fireEvent.click(screen.getByRole("button", { name: "Switch source" }));
  await waitFor(() => expect(screen.getByTestId("selected-source").textContent).toBe(sourceA));
  const video = screen.getByTestId("player-video") as HTMLVideoElement;
  await waitFor(() => expect(video.src).toBe(sourceA));
  setMediaValue(video, "currentTime", 0);
  fireEvent.loadedMetadata(video);
  await waitFor(() => expect(video.currentTime).toBe(15));
});
