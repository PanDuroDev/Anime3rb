import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activeLyricIndex } from "../components/MusicPlayer";
import { formatTime, playableStations, playableTracks, resetPlaybackSupport, type MusicStation, type MusicTrack } from "./music-api";
import { trackNamesFromFile } from "./music-library";
import { parseRoute, serializeRoute } from "./routes";

const track = (id: string, source: MusicTrack["source"]): MusicTrack => ({
  id, source, title: id, artist: "Artist", fullLength: source !== "deezer", explicit: false,
});
const station = (id: string, url: string, codec = "MP3"): MusicStation => ({ id, name: id, tags: [], url, codec });

describe("music routes", () => {
  it("parses and writes the three music pages", () => {
    expect(parseRoute("/music")).toEqual({ kind: "music", tab: "listen" });
    expect(parseRoute("/music/library")).toEqual({ kind: "music", tab: "library" });
    expect(parseRoute("/music/search")).toEqual({ kind: "music", tab: "search" });
    const route = { kind: "music", tab: "search", query: "هجوم العمالقة", source: "animethemes" } as const;
    const path = serializeRoute(route) as string;
    expect(path.startsWith("/music/search?q=")).toBe(true);
    expect(parseRoute(path)).toEqual(route);
  });

  it("rejects unknown music pages and sources", () => {
    for (const path of ["/music/charts", "/music?x=1", "/music/search?source=spotify", "/music/library?q=a", "/music/search?q=a&q=b"]) {
      expect(parseRoute(path).kind).toBe("not-found");
    }
  });
});

describe("lyrics timing", () => {
  const lines = [0, 1500, 4000, 9000].map((timeMs) => ({ timeMs, text: String(timeMs) }));
  it("finds the line being sung", () => {
    expect(activeLyricIndex(lines, -1)).toBe(-1);
    expect(activeLyricIndex(lines, 0)).toBe(0);
    expect(activeLyricIndex(lines, 3999)).toBe(1);
    expect(activeLyricIndex(lines, 4000)).toBe(2);
    expect(activeLyricIndex(lines, 60000)).toBe(3);
    expect(activeLyricIndex([], 1000)).toBe(-1);
  });
});

describe("music helpers", () => {
  it("reads artist and title from file names", () => {
    expect(trackNamesFromFile("LiSA - Gurenge.mp3")).toEqual({ artist: "LiSA", title: "Gurenge" });
    expect(trackNamesFromFile("عمرو دياب – تملي معاك.m4a")).toEqual({ artist: "عمرو دياب", title: "تملي معاك" });
    expect(trackNamesFromFile("track_01.flac")).toEqual({ artist: "Unknown artist", title: "track 01" });
  });

  it("formats song times", () => {
    expect(formatTime(0)).toBe("0:00");
    expect(formatTime(75.9)).toBe("1:15");
    expect(formatTime(3725)).toBe("1:02:05");
    expect(formatTime(null)).toBe("–:––");
  });
});

describe("what this device can play", () => {
  let canPlay: Record<string, string>;
  beforeEach(() => {
    canPlay = {};
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockImplementation((type) => (canPlay[type] ?? "") as CanPlayTypeResult);
    resetPlaybackSupport();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetPlaybackSupport();
  });

  it("hides Ogg anime themes where Ogg doesn't play", () => {
    const tracks = [track("animethemes:1", "animethemes"), track("deezer:2", "deezer")];
    expect(playableTracks(tracks).map((item) => item.id)).toEqual(["deezer:2"]);
    canPlay['audio/ogg; codecs="vorbis"'] = "probably";
    resetPlaybackSupport();
    expect(playableTracks(tracks)).toHaveLength(2);
  });

  it("keeps HLS radio only where HLS plays natively", () => {
    const stations = [
      station("radio:a", "https://a.example/live.mp3"),
      station("radio:b", "https://b.example/live/index.m3u8"),
      station("radio:c", "https://c.example/stream", "AAC+,HLS"),
    ];
    expect(playableStations(stations).map((item) => item.id)).toEqual(["radio:a"]);
    canPlay["application/vnd.apple.mpegurl"] = "maybe";
    resetPlaybackSupport();
    expect(playableStations(stations)).toHaveLength(3);
  });
});

describe("YouTube songs", () => {
  it("accept youtube as a music search source", () => {
    expect(parseRoute("/music/search?q=lisa&source=youtube")).toEqual({ kind: "music", tab: "search", query: "lisa", source: "youtube" });
  });
});
