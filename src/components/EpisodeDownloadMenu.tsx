import { useEffect, useState } from "react";
import { anime as fetchAnime, type Anime, type Episode } from "../lib/api";
import { downloadEpisode, episodeDownloadOptions, type EpisodeDownloadOption } from "../lib/episode-downloads";
import { animeUrlForEpisode, episodeNumber } from "../lib/episode-url";
import ContextMenu from "./ContextMenu";
import { qualityItems } from "./EpisodeDownloadButton";

/** What a card doesn't know: its title's details, kept with the file, and the qualities. */
async function loadChoices(url: string) {
  const [anime, options] = await Promise.all([fetchAnime(animeUrlForEpisode(url)), episodeDownloadOptions(url)]);
  const number = episodeNumber(url);
  const episode = anime.episodes.find((entry) => entry.url === url)
    ?? { number, name: `Episode ${number}`, url };
  return { anime, episode, options };
}

/** Asks a card's episode for its qualities, where the card's menu was. */
export default function EpisodeDownloadMenu({ url, name, x, y, onClose }: {
  url: string;
  name: string;
  x: number;
  y: number;
  onClose: () => void;
}) {
  const [choices, setChoices] = useState<{ anime: Anime; episode: Episode; options: EpisodeDownloadOption[] } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let closed = false;
    loadChoices(url).then(
      (loaded) => { if (!closed) setChoices(loaded); },
      (reason) => { if (!closed) setError(reason instanceof Error ? reason.message : String(reason)); },
    );
    return () => { closed = true; };
  }, [url]);

  return (
    <ContextMenu
      x={x}
      y={y}
      label="Download quality"
      title={`${name} · Episode ${episodeNumber(url)}`}
      note={error || (choices ? undefined : "Loading qualities…")}
      items={choices ? qualityItems(choices.options, (res) => void downloadEpisode(choices.anime, choices.episode, res)) : []}
      onClose={onClose}
    />
  );
}
