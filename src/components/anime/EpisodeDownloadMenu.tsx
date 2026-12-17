import { useEffect, useState } from "react";
import { anime as fetchAnime, type Anime, type Episode } from "../../lib/api";
import {
  canDownloadEpisode,
  downloadEpisode,
  episodeDownloadOptions,
  removeEpisode,
  useEpisodeDownloads,
  type EpisodeDownloadOption,
} from "../../lib/episode-downloads";
import { episodeNumber } from "../../lib/episode-url";
import { providerIdFromUrl } from "../../lib/media-identity";
import { ContextMenu, type ContextMenuItem } from "../../ui/ContextMenu";
import { qualityItems } from "./EpisodeDownloadButton";
import { errorText } from "../../lib/text";

/** What a card doesn't know: its title's details, kept with the file, and the qualities. */
async function loadChoices(url: string, titleUrl: string) {
  const [anime, options] = await Promise.all([fetchAnime(titleUrl), episodeDownloadOptions(url)]);
  return { anime, episode: episodeOf(anime, url), options };
}

function episodeOf(anime: Anime, url: string): Episode {
  const listed = anime.episodes.find((entry) => entry.url === url);
  if (listed) return listed;
  const movie = anime.playbackItem;
  if (movie?.url === url) return { id: movie.id, number: movie.number, name: movie.title, url };
  if (providerIdFromUrl(url) !== "anime3rb") throw new Error("This episode is no longer listed. Open its title to download it.");
  const number = episodeNumber(url);
  return { number, name: `Episode ${number}`, url };
}

/** The menu lines for an episode's download: none while it downloads. */
export function useDownloadItems(url: string, onChoose: () => void): ContextMenuItem[] {
  const { saved, jobs, ready } = useEpisodeDownloads();
  if (!ready || !canDownloadEpisode(url)) return [];
  const kept = saved.find((entry) => entry.episode.url === url);
  // A file that can't be deleted stays on the Downloads page, where it can be tried again.
  if (kept) return [{ label: "Remove download", icon: "delete", onSelect: () => void removeEpisode(kept).catch(() => undefined) }];
  const job = jobs.find((entry) => entry.episode.url === url);
  if (!job) return [{ label: "Download", icon: "download", keepOpen: true, onSelect: onChoose }];
  if (job.status !== "failed") return [];
  return [{ label: "Try the download again", icon: "download", onSelect: () => void downloadEpisode(job.anime, job.episode, job.res) }];
}

/** Asks a card's episode for its qualities, where the card's menu was. */
export default function EpisodeDownloadMenu({ url, titleUrl, title, x, y, onClose }: {
  url: string;
  titleUrl: string;
  title: string;
  x: number;
  y: number;
  onClose: () => void;
}) {
  const [choices, setChoices] = useState<{ anime: Anime; episode: Episode; options: EpisodeDownloadOption[] } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let closed = false;
    loadChoices(url, titleUrl).then(
      (loaded) => { if (!closed) setChoices(loaded); },
      (reason) => { if (!closed) setError(errorText(reason)); },
    );
    return () => { closed = true; };
  }, [url, titleUrl]);

  return (
    <ContextMenu
      x={x}
      y={y}
      label="Download quality"
      title={title}
      note={error || (choices ? undefined : "Loading qualities…")}
      items={choices ? qualityItems(choices.options, (res) => void downloadEpisode(choices.anime, choices.episode, res)) : []}
      onClose={onClose}
    />
  );
}
