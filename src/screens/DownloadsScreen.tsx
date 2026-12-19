import { useEffect, useRef, useState, type ReactNode } from "react";
import { episodeTitle } from "../components/anime/EpisodeCard";
import { providerIdFromUrl } from "../lib/media-identity";
import { Icon } from "../ui/Icon";
import { Img } from "../components/Img";
import MusicArt from "../components/music/MusicArt";
import {
  cancelEpisode,
  downloadEpisode,
  episodeLabel,
  inWatchingOrder,
  qualityLabel,
  removeEpisode,
  useEpisodeDownloads,
  type EpisodeJob,
  type SavedEpisode,
} from "../lib/episode-downloads";
import { itemId, SOURCE_LABELS, type MusicSource, type MusicTrack, type PlayableItem } from "../lib/music-api";
import { dismissDownload, downloadSong, removeDownload, useDownloads, type DownloadJob } from "../lib/music-downloads";
import { listLocalTracks, removeLocalTrack, subscribeLocalTracks } from "../lib/music-library";
import { formatBytes } from "../lib/update";
import { PlayAll, Section, trackItems, TrackRows } from "../components/music/MusicLists";
import { countOf, errorText } from "../lib/text";
import { Button } from "../ui/Button";
import { BrowseButton, EmptyState } from "../ui/EmptyState";
import { PageHeader } from "../ui/Heading";
import { ProgressBar } from "../ui/Poster";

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
  if (job.status === "finding") return "Looking for a server…";
  if (!job.received) return "Starting…";
  return job.total ? `${formatBytes(job.received)} of ${formatBytes(job.total)}` : formatBytes(job.received);
}

function Jobs({ jobs }: { jobs: Job[] }) {
  if (!jobs.length) return null;
  return (
    <Section title="Downloading" note={countOf(jobs.length, "item")}>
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
                {job.status === "downloading" && <ProgressBar label={`Downloading ${job.title}`} percent={percent} />}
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
    </Section>
  );
}

/**
 * An episode row's Remove, which asks first: it turns into "Delete from this
 * device?" with Delete and Cancel. Focus goes to Delete; Cancel or Escape
 * puts it back on Remove.
 */
function RemoveEpisode({ label, onRemove }: { label: string; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  const remove = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (!asking && returning.current) remove.current?.focus();
    returning.current = false;
  }, [asking]);
  const cancel = () => {
    returning.current = true;
    setAsking(false);
  };
  if (!asking) {
    return (
      <button ref={remove} type="button" className="music-control is-small" aria-label={`Remove ${label}`} title="Remove" onClick={() => setAsking(true)}>
        <Icon name="delete" size={16} />
      </button>
    );
  }
  return (
    <div
      className="downloads-confirm"
      role="group"
      aria-label={`Delete ${label} from this device?`}
      onKeyDown={(event) => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel(); }
      }}
    >
      <span className="downloads-confirm-question" aria-hidden="true">Delete from this device?</span>
      <Button variant="pill" autoFocus onClick={onRemove}>Delete</Button>
      <Button variant="pill" onClick={cancel}>Cancel</Button>
    </div>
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
      <Section key={url} title={anime.name} note={`${isMovie ? "Movie" : countOf(entries.length, "episode")} · ${formatBytes(size)}`}>
        <ul className="library-list downloads-episodes">
          {[...entries].sort((a, b) => inWatchingOrder(a.episode, b.episode)).map((entry) => {
            const name = isMovie ? "Movie" : `Episode ${entry.episode.number}`;
            const title = isMovie ? "" : episodeTitle(entry.episode.name, entry.episode.number, anime.provider ?? providerIdFromUrl(anime.url));
            return (
              <li key={entry.file} className="library-row downloads-episode">
                <button type="button" className="library-row-button" aria-label={`Play ${episodeLabel(entry)}`} onClick={() => onOpen(entry)}>
                  <span className="library-row-art"><Img src={anime.image || undefined} /></span>
                  <span className="library-row-copy">
                    <span className="library-row-title" dir="auto">{title ? `${name} · ${title}` : name}</span>
                    <span className="library-row-detail">{qualityLabel(entry.res)} · {formatBytes(entry.size)}</span>
                  </span>
                  <span className="history-play" aria-hidden="true"><Icon name="play" size={14} /></span>
                </button>
                <RemoveEpisode label={episodeLabel(entry)} onRemove={() => onRemove(entry)} />
              </li>
            );
          })}
        </ul>
      </Section>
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
  // With both, one number: the lists below say how many of each.
  const counts = [
    ...(episodes.saved.length && songs ? [countOf(count, "download")]
      : episodes.saved.length ? [countOf(count, "episode")]
      : songs ? [songCount(songs)] : []),
    ...(size ? [formatBytes(size)] : []),
  ].join(" · ");
  const problem = error ?? episodes.error ?? removeError;
  const report = (removal: Promise<unknown>) => {
    setRemoveError(null);
    removal.catch((reason) => setRemoveError(errorText(reason)));
  };
  const remove = (item: PlayableItem, from: (id: string) => Promise<unknown>) => report(from(itemId(item)));

  return (
    <section className="results downloads-page" aria-labelledby="downloads-heading">
      <PageHeader id="downloads-heading" title="Downloads" count={count > 0 && counts} />
      {problem && (
        <p className="music-local-note is-error" role="alert"><Icon name="warning" size={14} /> {problem}</p>
      )}
      <Jobs jobs={[...episodes.jobs.map(episodeJob), ...jobs.map(songJob)]} />
      <Episodes saved={episodes.saved} onOpen={onOpenEpisode} onRemove={(entry) => report(removeEpisode(entry))} />
      {SOURCES.map((source) => {
        const songs = saved.filter((song) => song.track.source === source);
        if (!songs.length) return null;
        const items = trackItems(songs.map((song) => song.track));
        const title = SOURCE_LABELS[source];
        return (
          <Section
            key={source}
            title={title}
            note={`${songCount(songs.length)} · ${formatBytes(songs.reduce((total, song) => total + song.size, 0))}`}
            action={<PlayAll items={items} title={title} />}
          >
            <TrackRows items={items} folded onRemove={(item) => remove(item, removeDownload)} />
          </Section>
        );
      })}
      {local && local.length > 0 && (
        <Section title="Added by you" note={songCount(local.length)} action={<PlayAll items={trackItems(local)} title="songs added by you" />}>
          <TrackRows items={trackItems(local)} folded onRemove={(item) => remove(item, removeLocalTrack)} />
        </Section>
      )}
      {ready && episodes.ready && local && count === 0 && jobs.length === 0 && episodes.jobs.length === 0 && (
        <EmptyState
          icon="download"
          title="No downloads yet"
          actions={(
            <div className="empty-state-actions">
              <BrowseButton onClick={onBrowse} />
              <Button variant="primary" onClick={onOpenMusic}>Open Music</Button>
            </div>
          )}
        >
          Episodes and songs you download play here without a connection.
        </EmptyState>
      )}
    </section>
  );
}
