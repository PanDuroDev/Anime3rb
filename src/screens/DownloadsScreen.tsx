import { useEffect, useState, type ReactNode } from "react";
import { episodeTitle } from "../components/EpisodeCard";
import { Icon } from "../components/Icon";
import { Img } from "../components/Img";
import MusicArt from "../components/MusicArt";
import {
  cancelEpisode,
  downloadEpisode,
  episodeLabel,
  inWatchingOrder,
  removeEpisode,
  useEpisodeDownloads,
  type EpisodeJob,
  type SavedEpisode,
} from "../lib/episode-downloads";
import { itemId, SOURCE_LABELS, type MusicSource, type MusicTrack, type PlayableItem } from "../lib/music-api";
import { dismissDownload, downloadSong, removeDownload, useDownloads, type DownloadJob } from "../lib/music-downloads";
import { listLocalTracks, removeLocalTrack, subscribeLocalTracks } from "../lib/music-library";
import { formatBytes } from "../lib/update";
import { PlayAll, Section, TrackRows } from "./MusicScreen";

const toItems = (tracks: MusicTrack[]): PlayableItem[] => tracks.map((track) => ({ kind: "track", track }));
const countOf = (count: number, noun: string) => `${count} ${count === 1 ? noun : `${noun}s`}`;
const songCount = (count: number) => countOf(count, "song");

/** Where a song was downloaded from, in the order the page lists them. */
const SOURCES: readonly MusicSource[] = ["animethemes", "audius"];

type Job = {
  key: string;
  title: string;
  art: ReactNode;
  status: DownloadJob["status"] | EpisodeJob["status"];
  received: number;
  total: number | null;
  error?: string;
  onRetry: () => void;
  /** Missing while it can't be stopped. */
  onCancel?: () => void;
};

const songJob = (job: DownloadJob): Job => ({
  ...job,
  key: job.track.id,
  title: job.track.title,
  art: <MusicArt src={job.track.artwork ?? null} icon="music" className="downloads-job-art" />,
  onRetry: () => void downloadSong(job.track),
  onCancel: job.status === "downloading" ? undefined : () => dismissDownload(job.track.id),
});

const episodeJob = (job: EpisodeJob): Job => ({
  ...job,
  key: job.file,
  title: episodeLabel(job),
  art: <span className="downloads-job-art"><Img src={job.anime.image || undefined} /></span>,
  onRetry: () => void downloadEpisode(job.anime, job.episode, job.res),
  onCancel: () => cancelEpisode(job.file),
});

function jobDetail(job: Job): string {
  if (job.status === "failed") return job.error ?? "The download failed.";
  if (job.status === "waiting") return "Waiting…";
  if (job.status === "checking") return "Complete the site's check in the window that opens";
  if (!job.received) return "Starting…";
  return job.total ? `${formatBytes(job.received)} of ${formatBytes(job.total)}` : formatBytes(job.received);
}

function Jobs({ jobs }: { jobs: Job[] }) {
  if (!jobs.length) return null;
  return (
    <section className="library-group" aria-label="Downloading">
      <h2 className="library-group-title">Downloading</h2>
      <ul className="library-list downloads-jobs">
        {jobs.map((job) => {
          // An episode's size is the site's estimate, so it can pass 100.
          const percent = job.total ? Math.min(100, Math.round((job.received / job.total) * 100)) : 0;
          return (
            <li key={job.key} className="library-row downloads-job">
              {job.art}
              <div className="library-row-copy">
                <span className="library-row-title" dir="auto">{job.title}</span>
                <span className={`library-row-detail${job.status === "failed" ? " is-error" : ""}`} role={job.status === "failed" ? "alert" : undefined} title={jobDetail(job)}>
                  {jobDetail(job)}
                </span>
                {job.status === "downloading" && (
                  <span className="history-progress" role="progressbar" aria-label={`Downloading ${job.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                    <i style={{ width: `${percent}%` }} />
                  </span>
                )}
              </div>
              <div className="downloads-job-actions">
                {job.status === "failed" && (
                  <button type="button" className="music-control is-small" aria-label={`Try ${job.title} again`} title="Try again" onClick={job.onRetry}>
                    <Icon name="refresh" size={16} />
                  </button>
                )}
                {job.onCancel && (
                  <button type="button" className="music-control is-small" aria-label={`Cancel ${job.title}`} title={job.status === "failed" ? "Remove" : "Cancel"} onClick={job.onCancel}>
                    <Icon name="close" size={14} />
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Kept episodes, one list for each title, in watching order. */
function Episodes({ saved, onOpen, onRemove }: {
  saved: SavedEpisode[];
  onOpen: (entry: SavedEpisode) => void;
  onRemove: (entry: SavedEpisode) => void;
}) {
  const titles = new Map<string, SavedEpisode[]>();
  for (const entry of saved) titles.set(entry.anime.url, [...(titles.get(entry.anime.url) ?? []), entry]);
  return [...titles.entries()].map(([url, entries]) => {
    const { anime } = entries[0];
    const isMovie = anime.kind === "movie";
    const size = entries.reduce((total, entry) => total + entry.size, 0);
    return (
      <section key={url} className="library-group" aria-label={anime.name}>
        <h2 className="library-group-title" dir="auto">{anime.name}</h2>
        <p className="downloads-group-note">{isMovie ? "Movie" : countOf(entries.length, "episode")} · {formatBytes(size)}</p>
        <ul className="library-list downloads-episodes">
          {[...entries].sort((a, b) => inWatchingOrder(a.episode, b.episode)).map((entry) => {
            const name = isMovie ? "Movie" : `Episode ${entry.episode.number}`;
            const title = isMovie ? "" : episodeTitle(entry.episode.name, entry.episode.number);
            return (
              <li key={entry.file} className="library-row downloads-episode">
                <button type="button" className="library-row-button" aria-label={`Play ${episodeLabel(entry)}`} onClick={() => onOpen(entry)}>
                  <span className="library-row-art"><Img src={anime.image || undefined} /></span>
                  <span className="library-row-copy">
                    <span className="library-row-title" dir="auto">{title ? `${name} · ${title}` : name}</span>
                    <span className="library-row-detail">{entry.res}p · {formatBytes(entry.size)}</span>
                  </span>
                  <span className="history-play" aria-hidden="true"><Icon name="play" size={14} /></span>
                </button>
                <button type="button" className="music-control is-small" aria-label={`Remove ${episodeLabel(entry)}`} title="Remove" onClick={() => onRemove(entry)}>
                  <Icon name="delete" size={16} />
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    );
  });
}

function useLocalTracks(): MusicTrack[] | null {
  const [tracks, setTracks] = useState<MusicTrack[] | null>(null);
  useEffect(() => {
    const refresh = () => void listLocalTracks().then(setTracks, () => setTracks([]));
    refresh();
    return subscribeLocalTracks(refresh);
  }, []);
  return tracks;
}

/** Everything on this device that plays without a connection, by where it came from. */
export default function DownloadsScreen({ onOpenMusic, onBrowse, onOpenEpisode }: {
  onOpenMusic: () => void;
  onBrowse: () => void;
  onOpenEpisode: (entry: SavedEpisode) => void;
}) {
  const episodes = useEpisodeDownloads();
  const { saved, jobs, ready, error } = useDownloads();
  const local = useLocalTracks();
  const [removeError, setRemoveError] = useState<string | null>(null);
  const size = [...saved, ...episodes.saved].reduce((total, entry) => total + entry.size, 0);
  const songs = saved.length + (local?.length ?? 0);
  const count = songs + episodes.saved.length;
  const counts = [
    ...(episodes.saved.length ? [countOf(episodes.saved.length, "episode")] : []),
    ...(songs ? [songCount(songs)] : []),
    ...(size ? [formatBytes(size)] : []),
  ].join(" · ");
  const problem = error ?? episodes.error ?? removeError;
  const report = (removal: Promise<unknown>) => {
    setRemoveError(null);
    removal.catch((reason) => setRemoveError(reason instanceof Error ? reason.message : String(reason)));
  };
  const remove = (item: PlayableItem, from: (id: string) => Promise<unknown>) => report(from(itemId(item)));

  return (
    <section className="results downloads-page" aria-labelledby="downloads-heading">
      <header className="library-section-head">
        <div className="library-heading-copy">
          <h1 id="downloads-heading">Downloads</h1>
        </div>
        {count > 0 && (
          <span className="count library-count" aria-live="polite" aria-atomic="true">
            {counts}
          </span>
        )}
      </header>
      {problem && (
        <p className="music-local-note is-error" role="alert"><Icon name="warning" size={14} /> {problem}</p>
      )}
      <Jobs jobs={[...episodes.jobs.map(episodeJob), ...jobs.map(songJob)]} />
      <Episodes saved={episodes.saved} onOpen={onOpenEpisode} onRemove={(entry) => report(removeEpisode(entry))} />
      {SOURCES.map((source) => {
        const songs = saved.filter((song) => song.track.source === source);
        if (!songs.length) return null;
        const items = toItems(songs.map((song) => song.track));
        const title = SOURCE_LABELS[source];
        return (
          <Section
            key={source}
            title={title}
            note={`${songCount(songs.length)} · ${formatBytes(songs.reduce((total, song) => total + song.size, 0))}`}
            action={<PlayAll items={items} title={title} />}
          >
            <TrackRows items={items} numbered folded onRemove={(item) => remove(item, removeDownload)} />
          </Section>
        );
      })}
      {local && local.length > 0 && (
        <Section title="Added by you" note={songCount(local.length)} action={<PlayAll items={toItems(local)} title="songs added by you" />}>
          <TrackRows items={toItems(local)} numbered folded onRemove={(item) => remove(item, removeLocalTrack)} />
        </Section>
      )}
      {ready && episodes.ready && local && count === 0 && jobs.length === 0 && episodes.jobs.length === 0 && (
        <div className="empty-state" role="status">
          <span className="empty-state-mark" aria-hidden="true"><Icon name="download" size={22} /></span>
          <h2>No downloads yet</h2>
          <p>Episodes and songs you download play here without a connection.</p>
          <div className="downloads-empty-actions">
            <button className="primary" type="button" onClick={onBrowse}>Browse anime</button>
            <button className="ghost" type="button" onClick={onOpenMusic}>Open Music</button>
          </div>
        </div>
      )}
    </section>
  );
}
