import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Anime, Episode } from "../../lib/api";
import {
  canDownloadEpisode,
  downloadEpisode,
  episodeDownloadOptions,
  qualityLabel,
  useEpisodeDownloads,
  type EpisodeDownloadOption,
} from "../../lib/episode-downloads";
import { formatBytes } from "../../lib/update";
import { ContextMenu, type ContextMenuItem, type ContextMenuPoint } from "../../ui/ContextMenu";
import { Icon } from "../../ui/Icon";
import { errorText } from "../../lib/text";

/** A menu line for each quality the episode can be kept in. */
export const qualityItems = (options: EpisodeDownloadOption[], choose: (res: number) => void): ContextMenuItem[] =>
  options.map((option) => ({
    label: option.size ? `${qualityLabel(option.res)} · ${formatBytes(option.size)}` : qualityLabel(option.res),
    icon: "download",
    onSelect: () => choose(option.res),
  }));

/**
 * Keeps the episode for offline: asks for a quality, then a ring fills while
 * it arrives. Removing is on the Downloads page.
 */
export default function EpisodeDownloadButton({ anime, episode }: { anime: Anime; episode: Episode }) {
  const { saved, jobs } = useEpisodeDownloads();
  const [menu, setMenu] = useState<(ContextMenuPoint & { options: EpisodeDownloadOption[] }) | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const current = useRef(episode.url);
  current.current = episode.url;
  useEffect(() => {
    setMenu(null);
    setAsking(false);
    setError("");
  }, [episode.url]);

  if (!canDownloadEpisode(episode.url)) return null;
  const isSaved = saved.some((entry) => entry.episode.url === episode.url);
  const job = jobs.find((entry) => entry.episode.url === episode.url);
  const busy = asking || (job !== undefined && job.status !== "failed");
  const problem = error || (job?.status === "failed" ? job.error ?? "The download failed." : "");
  const label = isSaved ? "Downloaded"
    : asking ? "Loading qualities"
    : job?.status === "checking" ? "Complete the site's check in the window that opens"
    : job?.status === "finding" ? "Looking for a server"
    : busy ? "Downloading"
    : problem ? "Download failed. Try again" : "Download episode";

  const choose = async (button: HTMLElement) => {
    const { url } = episode;
    const box = button.getBoundingClientRect();
    setError("");
    setAsking(true);
    try {
      const options = await episodeDownloadOptions(url);
      if (current.current === url) setMenu({ x: box.right, y: box.bottom + 6, options });
    } catch (reason) {
      if (current.current === url) setError(errorText(reason));
    } finally {
      if (current.current === url) setAsking(false);
    }
  };

  return (
    <>
      {problem && <span className="episode-download-error" role="alert" title={problem}>{problem}</span>}
      <button
        type="button"
        className={`music-control is-small music-download episode-download${isSaved ? " is-on" : ""}${busy ? " is-busy" : ""}`}
        aria-label={label}
        title={label}
        disabled={busy || isSaved}
        style={{ "--progress": `${job?.total ? Math.min(100, (job.received / job.total) * 100) : 0}%` } as CSSProperties}
        onClick={(event) => void choose(event.currentTarget)}
      >
        <Icon name={isSaved ? "check" : problem ? "refresh" : "download"} size={busy ? 14 : 20} />
      </button>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label="Download quality"
          title="Download for offline"
          items={qualityItems(menu.options, (res) => void downloadEpisode(anime, episode, res))}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
