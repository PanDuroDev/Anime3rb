import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  search: vi.fn(),
  execute: vi.fn(),
  getPlaylist: vi.fn(),
  create: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke, Channel: class {} }));
vi.mock("youtubei.js/web", () => ({
  Innertube: { create: mocks.create },
  Log: { Level: { NONE: 0 }, setLevel: vi.fn() },
}));

const song = (id: string, title: string, artist = "LiSA") => ({
  type: "MusicResponsiveListItem", id, title, artists: [{ name: artist }], album: { name: "Album" }, duration: { seconds: 238 },
  thumbnail: { contents: [{ url: "https://yt3.googleusercontent.com/x=w120-h120-l90-rj" }] },
});
const video = (id: string, title: string, channel: string, seconds = 240) => ({
  type: "MusicResponsiveListItem", id, title, authors: [{ name: channel }], duration: { seconds },
});
const found = (songs: unknown[], videos: unknown[]) =>
  mocks.search.mockImplementation((_query: string, { type }: { type: string }) =>
    Promise.resolve(type === "song" ? { songs: { contents: songs } } : { videos: { contents: videos } }));

/** What Rust answers, by command. */
let rust: Record<string, (args: Record<string, unknown>) => unknown>;
let source: typeof import("./youtube-source");
let api: typeof import("./music-api");
beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  localStorage.clear();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  rust = { music_youtube_names: ({ videos }) => (videos as [string, string][]).map(([title, channel]) => [channel, title]) };
  mocks.invoke.mockImplementation((command: string, args: Record<string, unknown>) => Promise.resolve(rust[command](args)));
  mocks.create.mockResolvedValue({ music: { search: mocks.search, getPlaylist: mocks.getPlaylist }, actions: { execute: mocks.execute } });
  source = await import("./youtube-source");
  api = await import("./music-api");
});

it("lists songs before videos, without repeats or rows that don't play", async () => {
  found(
    [song("TqyfmFaZlqw", "Gurenge"), { type: "x", title: "An album", id: "MPREb_123" }],
    [video("TqyfmFaZlqw", "Gurenge again", "LiSA"), video("x1FV6IrjZCY", "Crossing Field", "LiSA")],
  );
  const tracks = await source.youTubeSearch("lisa", "SA");
  expect(tracks.map((track) => track.id)).toEqual(["youtube:TqyfmFaZlqw", "youtube:x1FV6IrjZCY"]);
  expect(tracks[0]).toMatchObject({ artist: "LiSA", album: "Album", durationSeconds: 238, artwork: "https://yt3.googleusercontent.com/x=w544-h544-l90-rj" });
  expect(tracks[1].artwork).toBe("https://i.ytimg.com/vi/x1FV6IrjZCY/hqdefault.jpg");
});

it("tells nothing found from an answer it can't read", async () => {
  found([], []);
  expect(await source.youTubeSearch("zzqx")).toEqual([]);
  found([{ type: "Changed" }], []);
  await expect(source.youTubeSearch("zzqx")).rejects.toThrow("couldn't be read");
});

it("asks without a country where YouTube doesn't know it", async () => {
  mocks.search.mockRejectedValueOnce(new Error("Request to search failed with status code 400"))
    .mockRejectedValueOnce(new Error("Request to search failed with status code 400"))
    .mockImplementation(() => Promise.resolve({ songs: { contents: [song("TqyfmFaZlqw", "Gurenge")] } }));
  expect(await source.youTubeSearch("lisa", "SY")).toHaveLength(1);
  expect(await source.youTubeSearch("lisa", "SY")).toHaveLength(1);
  expect(mocks.create.mock.calls.map(([options]) => options.location)).toEqual(["SY", undefined]);
});

it("reads the daily chart of a country and leaves Shorts out", async () => {
  mocks.execute.mockResolvedValue({ contents_memo: new Map([["MusicCarouselShelf", [{ contents: [
    { id: "VL1", title: { text: "Top 100 Live Performances - Japan" } },
    { id: "VL2", title: { text: "Trending 20 Japan" } },
    { id: "VL3", title: { text: "Daily Top Music Videos - Japan" } },
  ] }]]]) });
  mocks.getPlaylist.mockResolvedValue({ contents: [video("x1FV6IrjZCY", "Song", "A"), video("EgmXTmj62ic", "Short", "B", 30)] });
  const sections = await source.youTubeCharts("JP");
  expect(mocks.getPlaylist).toHaveBeenCalledWith("VL3");
  expect(sections.map((section) => [section.id, section.tracks.length])).toEqual([["top-tracks", 1]]);
});

const empty = { tracks: [], stations: [], unavailable: [] };
const searches = () => mocks.invoke.mock.calls.filter(([command]) => command === "music_search").map(([, args]) => [args.source, args.skipYoutube]);

it("never spends the shared quota while youtube.js answers", async () => {
  found([song("TqyfmFaZlqw", "Gurenge")], []);
  rust.music_search = () => empty;
  expect((await api.musicSearch("gurenge")).tracks).toHaveLength(1);
  expect(searches()).toEqual([[null, true]]);
});

it("falls back to Rust for YouTube, then to Audius", async () => {
  mocks.search.mockRejectedValue(new Error("blocked"));
  rust.music_search = ({ source: from }) => from === "youtube"
    ? { ...empty, unavailable: ["youtube"] }
    : from === "audius" ? { ...empty, tracks: [{ id: "audius:1", source: "audius", title: "T", artist: "A" }] } : empty;
  const result = await api.musicSearch("gurenge");
  expect(result.tracks.map((track) => track.id)).toEqual(["audius:1"]);
  expect(result.unavailable).toEqual(["youtube"]);
  expect(searches()).toEqual(expect.arrayContaining([[null, true], ["youtube", false], ["audius", false]]));
});

it("asks for the Data API's charts only when youtube.js has none", async () => {
  mocks.execute.mockRejectedValue(new Error("blocked"));
  rust.music_home = () => ({ sections: [], unavailable: [] });
  await api.musicHome("SA");
  const asked = mocks.invoke.mock.calls.filter(([command]) => command === "music_home").map(([, args]) => args.skipYoutube);
  expect(asked).toEqual([true, false]);
});
