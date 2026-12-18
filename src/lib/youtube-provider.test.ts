import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), search: vi.fn(), charts: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke, Channel: class {} }));
vi.mock("./youtube-source", () => ({ youTubeSearch: mocks.search, youTubeCharts: mocks.charts }));

const track = (id: string, source = "youtube") => ({ id: `${source}:${id}`, source, title: id, artist: "A", fullLength: true, explicit: false });
const empty = { tracks: [], stations: [], unavailable: [] as string[] };
const sound = () => {
  const type = new TextEncoder().encode("audio/mp4");
  return new Uint8Array([type.length, ...type, 1, 2]).buffer;
};

/** What Rust answers, by command, and what it was asked, in order. */
let rust: Record<string, (args: Record<string, unknown>) => unknown>;
let provider: typeof import("./youtube-provider");
let api: typeof import("./music-api");
const asked = () => mocks.invoke.mock.calls.map(([command, args]) => [command, args.source ?? args.kind ?? args.id ?? null].filter(Boolean).join(":"));

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  delete window.Anime3rbAndroid;
  delete window.__kuroganeYtdlp;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  rust = { music_search: () => empty };
  mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) => rust[command](args));
  provider = await import("./youtube-provider");
  api = await import("./music-api");
});

it("asks youtube.js alone while it works", async () => {
  mocks.search.mockResolvedValue([track("a")]);
  expect((await api.musicSearch("song")).tracks).toHaveLength(1);
  // The other sources, without YouTube.
  expect(mocks.invoke.mock.calls).toEqual([["music_search", expect.objectContaining({ source: null, skipYoutube: true })]]);
});

it("goes to yt-dlp, then the Data API, one at a time, and leaves out what failed", async () => {
  mocks.search.mockRejectedValue(new Error("layout changed"));
  rust.music_ytdlp_list = () => [track("b")];
  expect((await provider.searchYouTube("one")).map((song) => song.id)).toEqual(["youtube:b"]);
  expect(asked()).toEqual(["music_ytdlp_list:search"]);

  rust.music_ytdlp_list = () => Promise.reject(new Error("HTTP 500"));
  rust.music_search = () => ({ ...empty, tracks: [track("c")] });
  mocks.invoke.mockClear();
  expect((await provider.searchYouTube("two")).map((song) => song.id)).toEqual(["youtube:c"]);
  expect(asked()).toEqual(["music_ytdlp_list:search", "music_search:youtube"]);

  // Both rest now: only the Data API is asked.
  mocks.invoke.mockClear();
  await provider.searchYouTube("three");
  expect(asked()).toEqual(["music_search:youtube"]);
  expect(mocks.search).toHaveBeenCalledTimes(1);

  provider.wakeYouTube();
  await provider.searchYouTube("four");
  expect(mocks.search).toHaveBeenCalledTimes(2);
});

it("doesn't hold it against yt-dlp that it is still being downloaded", async () => {
  mocks.search.mockRejectedValue(new Error("x"));
  rust.music_ytdlp_list = () => Promise.reject(new Error("yt-dlp is being downloaded"));
  rust.music_search = () => ({ ...empty, tracks: [track("c")] });
  await provider.searchYouTube("one");
  mocks.invoke.mockClear();
  await provider.searchYouTube("two");
  expect(asked()).toEqual(["music_ytdlp_list:search", "music_search:youtube"]);
});

it("uses Audius when nothing reaches YouTube", async () => {
  mocks.search.mockRejectedValue(new Error("x"));
  rust.music_ytdlp_list = () => Promise.reject(new Error("x"));
  rust.music_search = ({ source }) => source === "youtube" ? { ...empty, unavailable: ["youtube"] }
    : source === "audius" ? { ...empty, tracks: [track("d", "audius")] } : empty;
  const result = await api.musicSearch("song");
  expect(result.tracks.map((song) => song.id)).toEqual(["audius:d"]);
  expect(result.unavailable).toEqual(["youtube"]);
});

it("reads a chart youtube.js found before with yt-dlp, then asks the Data API", async () => {
  mocks.charts.mockImplementation(async (_country, found) => {
    found("SA", "PL123");
    return [];
  });
  await provider.chartsFromYouTube("SA");
  mocks.charts.mockRejectedValue(new Error("x"));
  rust.music_ytdlp_list = ({ value }) => (value === "PL123" ? [track("e")] : []);
  expect((await provider.chartsFromYouTube("SA"))[0].tracks).toHaveLength(1);
  // No chart known for this country.
  rust.music_youtube_charts = () => ({ sections: [{ id: "top-tracks" }], unavailable: [] });
  expect(await provider.chartsFromYouTube("JP")).toEqual([{ id: "top-tracks" }]);
});

it("puts Audius on the page when YouTube has no charts at all, asking only for it", async () => {
  mocks.charts.mockRejectedValue(new Error("x"));
  rust.music_youtube_charts = () => ({ sections: [], unavailable: ["youtube"] });
  rust.music_home = ({ onlyAudius }) => (onlyAudius
    ? { sections: [{ id: "trending-audius", title: "Audius", tracks: [track("au")], stations: [] }], unavailable: ["youtube"] }
    : { sections: [{ id: "anime-themes", title: "Themes", tracks: [track("th")], stations: [] }], unavailable: [] });
  const home = await api.musicHome("SA");
  const homes = mocks.invoke.mock.calls.filter(([command]) => command === "music_home").map(([, args]) => [args.withoutYoutube, args.onlyAudius ?? false]);
  expect(homes).toEqual([[false, false], [true, true]]);
  expect(home.sections.map((section) => section.id)).toEqual(["trending-audius", "anime-themes"]);
  expect(home.unavailable).toEqual(["youtube"]);
});

it("wakes YouTube's resting tools for a search's Try again", async () => {
  mocks.search.mockRejectedValue(new Error("x"));
  rust.music_ytdlp_list = () => Promise.reject(new Error("x"));
  rust.music_search = () => ({ tracks: [], stations: [], unavailable: ["youtube"] });
  expect((await api.musicSearch("wake", "youtube")).unavailable).toContain("youtube");
  const asked = mocks.search.mock.calls.length;
  mocks.search.mockResolvedValue([track("w")]);
  // The cached answer, with youtube.js resting.
  await api.musicSearch("wake", "youtube");
  expect(mocks.search.mock.calls.length).toBe(asked);
  const again = await api.refreshMusicSearch("wake", "youtube");
  expect(mocks.search.mock.calls.length).toBe(asked + 1);
  expect(again.tracks.map((song) => song.id)).toEqual(["youtube:w"]);
});

it("fetches a song once however many want it, and keeps the last three", async () => {
  rust.music_youtube_audio = sound;
  const song = track("a");
  const [one, two] = await Promise.all([provider.youTubeSound(song), provider.youTubeSound(song)]);
  expect(one).toBe(two);
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
  for (const id of ["b", "c", "d"]) await provider.youTubeSound(track(id));
  expect(["a", "b", "c", "d"].map((id) => provider.soundReady(`youtube:${id}`))).toEqual([false, true, true, true]);
});

it("prepares nothing while a song is being fetched, and rests after two failures", async () => {
  let give = (_song: ArrayBuffer) => {};
  rust.music_youtube_audio = () => new Promise<ArrayBuffer>((resolve) => { give = resolve; });
  const wanted = provider.youTubeSound(track("a"));
  expect(provider.prepareSound(track("b"))).toBe(false);
  await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(1));
  give(sound());
  await wanted;
  expect(provider.prepareSound(track("b"))).toBe(true);
  await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
  give(sound());
  await provider.youTubeSound(track("b"));

  rust.music_youtube_audio = () => Promise.reject(new Error("HTTP 403"));
  await expect(provider.youTubeSound(track("c"))).rejects.toThrow();
  expect(provider.soundAvailable()).toBe(true);
  await expect(provider.youTubeSound(track("d"))).rejects.toThrow();
  expect(provider.soundAvailable()).toBe(false);
});

it("asks for another address once when YouTube cuts the first short", async () => {
  const answers = [() => Promise.reject(new Error("YouTube refused part of the song at this address")), sound];
  rust.music_youtube_audio = () => answers.shift()!();
  expect((await provider.youTubeSound(track("a"))).size).toBe(2);
  expect(mocks.invoke).toHaveBeenCalledTimes(2);
});

it("asks the phone's own yt-dlp on Android and gives Rust what it found", async () => {
  const bridge = vi.fn((id: number, kind: string, _value: string) => {
    queueMicrotask(() => window.__kuroganeYtdlp!(id, JSON.stringify(
      kind === "audio" ? { url: "https://a.googlevideo.com/x" } : kind === "search" ? { entries: [{ id: "x" }] } : { error: "Sign in" })));
    return true;
  });
  window.Anime3rbAndroid = { setPlayerUiState: () => {}, setPlayerPlaybackActive: () => {}, ytdlp: bridge };
  rust.music_youtube_audio = sound;
  rust.music_ytdlp_tracks = ({ entries }) => (entries as { id: string }[]).map(({ id }) => track(id));
  const ytdlp = await import("./ytdlp");
  expect((await ytdlp.ytdlpAudio(track("dQw4w9WgXcQ"))).size).toBe(2);
  expect(bridge).toHaveBeenLastCalledWith(expect.any(Number), "audio", "dQw4w9WgXcQ");
  expect(mocks.invoke).toHaveBeenLastCalledWith("music_youtube_audio", { id: "youtube:dQw4w9WgXcQ", url: "https://a.googlevideo.com/x" });
  expect((await ytdlp.ytdlpSearch("song")).map((song) => song.id)).toEqual(["youtube:x"]);
  await expect(ytdlp.ytdlpPlaylist("PL1")).rejects.toThrow("Sign in");
  bridge.mockReturnValue(false);
  await expect(ytdlp.ytdlpSearch("song")).rejects.toThrow("busy");
});
