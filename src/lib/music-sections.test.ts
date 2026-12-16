import { expect, it } from "vitest";
import type { MusicSection, MusicStation, MusicTrack } from "./music-api";
import { listenSections } from "./music-sections";

const songs = (id: string, ...tracks: string[]): MusicSection =>
  ({ id, title: id, stations: [], tracks: tracks.map((track) => ({ id: track }) as MusicTrack) });
const radio = (id: string, ...stations: string[]): MusicSection =>
  ({ id, title: id, tracks: [], stations: stations.map((station) => ({ id: station }) as MusicStation) });

it("puts anime themes after the top songs and shows a song once", () => {
  const sections = listenSections({
    sections: [songs("top-tracks", "a", "b"), songs("popular-japan", "b", "c"), songs("anime-themes", "t")],
    unavailable: [],
  });
  expect(sections.map((section) => section.id)).toEqual(["top-tracks", "anime-themes", "popular-japan"]);
  expect(sections[2].tracks.map((track) => track.id)).toEqual(["c"]);
});

it("makes one radio shelf, with nearby stations first", () => {
  const sections = listenSections({
    sections: [radio("radio-top", "x", "y"), radio("radio-local", "y", "z"), songs("new-shelf", "n")],
    unavailable: [],
  });
  expect(sections.map((section) => section.id)).toEqual(["new-shelf", "radio"]);
  expect(sections[1].stations.map((station) => station.id)).toEqual(["y", "z", "x"]);
});
