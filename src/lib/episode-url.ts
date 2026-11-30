import { canonicalAnimeUrlFromEpisode } from "./continue-watching";

export const episodeNumber = (url: string) =>
  Number(url.split("/").pop() || 0);

export const animeUrlForEpisode = (episodeUrl: string) =>
  canonicalAnimeUrlFromEpisode(episodeUrl) ??
  episodeUrl.replace("/episode/", "/titles/").replace(/\/[^/]+$/, "");
