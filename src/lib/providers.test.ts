import { describe, expect, it } from "vitest";
import {
  CAPABILITIES,
  findProvider,
  supportsCapability,
  visibleCapabilities,
  type MediaWork,
  type PlaybackItem,
  type PlaybackOffer,
  type ProviderEntry,
} from "./providers";

const anime3rb: ProviderEntry = {
  id: "anime3rb",
  name: "Anime3rb",
  capabilities: {
    movies: true,
    series: true,
    anime: true,
    subtitles: false,
    servers: true,
    embeds: true,
  },
};

const moviesOnly: ProviderEntry = {
  id: "movies-only",
  name: "Movies Only",
  capabilities: {
    movies: true,
    series: false,
    anime: false,
    subtitles: false,
    servers: false,
    embeds: false,
  },
};

describe("provider capabilities", () => {
  it("hides unsupported capabilities instead of exposing false flags as features", () => {
    expect(visibleCapabilities(moviesOnly)).toEqual(["movies"]);
    expect(visibleCapabilities(anime3rb)).toEqual([
      "movies",
      "series",
      "anime",
      "servers",
      "embeds",
    ]);
  });

  it("reads only the capability the provider declares", () => {
    expect(supportsCapability(anime3rb, "anime")).toBe(true);
    expect(supportsCapability(anime3rb, "subtitles")).toBe(false);
    expect(supportsCapability(moviesOnly, "anime")).toBe(false);
    expect(CAPABILITIES).toHaveLength(6);
  });

  it("finds a provider by its stable id", () => {
    expect(findProvider([anime3rb, moviesOnly], "movies-only")).toBe(moviesOnly);
    expect(findProvider([anime3rb], "missing")).toBeUndefined();
  });
});

describe("generic media contracts", () => {
  it("contain no Anime3rb-specific field names", () => {
    const forbidden = [
      "animeUrl",
      "episodeUrl",
      "filler",
      "kitsu",
      "anime3rb",
      "vid3rb",
      "thumbnailPage",
    ];
    const work: MediaWork = {
      id: "work-1",
      provider: "anime3rb",
      kind: "anime",
      title: "Example",
      url: "https://example.test/work/1",
      image: "",
      description: "",
      genres: [],
    };
    const item: PlaybackItem = {
      id: "item-1",
      workId: work.id,
      number: 1,
      title: "Episode 1",
      url: "https://example.test/watch/1",
    };
    const offer: PlaybackOffer = {
      label: "1080p",
      resolution: 1080,
      url: "https://cdn.example.test/1080.m3u8",
      server: null,
      embed: false,
      subtitles: [],
    };

    for (const value of [work, item, offer]) {
      for (const key of Object.keys(value)) {
        expect(forbidden).not.toContain(key);
      }
    }
  });
});
