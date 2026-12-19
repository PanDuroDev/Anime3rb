import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Anime, Card } from "../../lib/api";

const api = vi.hoisted(() => ({
  anime: vi.fn(),
  loadProviderRegistry: vi.fn().mockResolvedValue([{ id: "anime3rb" }]),
}));

vi.mock("../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/api")>();
  return {
    ...actual,
    anime: api.anime,
    loadProviderRegistry: api.loadProviderRegistry,
  };
});

import {
  cardNeedsWorkResolution,
  resolveAnimeForCard,
  watchlistAnimeForCard,
} from "./Catalog";

const akwamEpisode: Card = {
  name: "Episode 10",
  url: "https://akwam.ss/episode/107015/show/episode-10",
  image: "episode.webp",
  providerId: "akwam",
  mediaId: "akwam:episode:107015",
};

const qessetEpisode: Card = {
  name: "الحلقة 1",
  url: "https://qesset.net/clarus/hercai-episode-1/",
  image: "episode.webp",
  providerId: "qesset",
  mediaId: "qesset:episode:hercai-episode-1",
};

describe("episode cards and saved title identity", () => {
  beforeEach(() => api.anime.mockReset());

  it.each([
    akwamEpisode,
    qessetEpisode,
    {
      name: "الحلقة 10",
      url: "https://myseed.tv/animal-control-s5-eps10/",
      image: "episode.webp",
      providerId: "arabseed",
      mediaId: "arabseed:animal-control-s5-eps10",
    },
    {
      name: "Episode 10",
      url: "https://wyn.ahwaktv.net/watch.php?vid=3E1d157ef",
      image: "episode.webp",
      providerId: "wyn",
      mediaId: "wyn:video:3E1d157ef",
    },
  ] as Card[])("does not expose an episode page as a standalone saved title: %o", (card) => {
    expect(cardNeedsWorkResolution(card)).toBe(true);
    expect(watchlistAnimeForCard(card)).toBeNull();
  });

  it("resolves an episode page to its parent title before saving", async () => {
    const parent: Anime = {
      id: "qesset:series:hercai",
      provider: "qesset",
      kind: "series",
      name: "Hercai",
      url: "https://qesset.net/yeni-show/hercai/",
      image: "hercai.webp",
      description: "",
      genres: [],
      episodes: [],
    };
    api.anime.mockResolvedValue(parent);

    await expect(resolveAnimeForCard(qessetEpisode)).resolves.toEqual({
      url: parent.url,
      name: parent.name,
      image: parent.image,
      providerId: "qesset",
      mediaId: "qesset:series:hercai",
    });
    expect(api.anime).toHaveBeenCalledWith(qessetEpisode.url, "qesset");
  });
});
