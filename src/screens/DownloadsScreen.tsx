import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import MusicArt from "../components/MusicArt";
import { itemId, SOURCE_LABELS, type MusicSource, type MusicTrack, type PlayableItem } from "../lib/music-api";
import { dismissDownload, downloadSong, removeDownload, useDownloads, type DownloadJob } from "../lib/music-downloads";
import { listLocalTracks, removeLocalTrack, subscribeLocalTracks } from "../lib/music-library";
import { formatBytes } from "../lib/update";
import { PlayAll, Section, TrackRows } from "./MusicScreen";

const toItems = (tracks: MusicTrack[]): PlayableItem[] => tracks.map((track) => ({ kind: "track", track }));
const songCount = (count: number) => `${count} ${count === 1 ? "song" : "songs"}`;

/** Where a song was downloaded from, in the order the page lists them. */
const SOURCES: readonly MusicSource[] = ["animethemes", "audius"];

function jobDetail(job: DownloadJob): string {
  if (job.status === "failed") return job.error ?? "The download failed.";
  if (job.status === "waiting") return "Waiting…";
  if (!job.received) return "Starting…";
  return job.total ? `${formatBytes(job.received)} of ${formatBytes(job.total)}` : formatBytes(job.received);
}

function Jobs({ jobs }: { jobs: DownloadJob[] }) {
  if (!jobs.length) return null;
  return (
    <section className="library-group" aria-label="Downloading">
      <h2 className="library-group-title">Downloading</h2>
      <ul className="library-list downloads-jobs">
        {jobs.map((job) => {
          const { track } = job;
          const percent = job.total ? Math.round((job.received / job.total) * 100) : 0;
          return (
            <li key={track.id} className="library-row downloads-job">
              <MusicArt src={track.artwork ?? null} icon="music" className="downloads-job-art" />
              <div className="library-row-copy">
                <span className="library-row-title" dir="auto">{track.title}</span>
                <span className={`library-row-detail${job.status === "failed" ? " is-error" : ""}`} role={job.status === "failed" ? "alert" : undefined} title={jobDetail(job)}>
                  {jobDetail(job)}
                </span>
                {job.status === "downloading" && (
                  <span className="history-progress" role="progressbar" aria-label={`Downloading ${track.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                    <i style={{ width: `${percent}%` }} />
                  </span>
                )}
              </div>
              <div className="downloads-job-actions">
                {job.status === "failed" && (
                  <button type="button" className="music-control is-small" aria-label={`Try ${track.title} again`} title="Try again" onClick={() => void downloadSong(track)}>
                    <Icon name="refresh" size={16} />
                  </button>
                )}
                {job.status !== "downloading" && (
                  <button type="button" className="music-control is-small" aria-label={`Cancel ${track.title}`} title="Remove" onClick={() => dismissDownload(track.id)}>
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
export default function DownloadsScreen({ onOpenMusic }: { onOpenMusic: () => void }) {
  const { saved, jobs, ready, error } = useDownloads();
  const local = useLocalTracks();
  const [removeError, setRemoveError] = useState<string | null>(null);
  const size = saved.reduce((total, song) => total + song.size, 0);
  const count = saved.length + (local?.length ?? 0);
  const problem = error ?? removeError;
  const remove = (item: PlayableItem, from: (id: string) => Promise<unknown>) => {
    setRemoveError(null);
    from(itemId(item)).catch((reason) => setRemoveError(reason instanceof Error ? reason.message : String(reason)));
  };

  return (
    <section className="results downloads-page" aria-labelledby="downloads-heading">
      <header className="library-section-head">
        <div className="library-heading-copy">
          <h1 id="downloads-heading">Downloads</h1>
        </div>
        {count > 0 && (
          <span className="count library-count" aria-live="polite" aria-atomic="true">
            {songCount(count)}{size > 0 && ` · ${formatBytes(size)}`}
          </span>
        )}
      </header>
      {problem && (
        <p className="music-local-note is-error" role="alert"><Icon name="warning" size={14} /> {problem}</p>
      )}
      <Jobs jobs={jobs} />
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
      {ready && local && count === 0 && jobs.length === 0 && (
        <div className="empty-state" role="status">
          <span className="empty-state-mark" aria-hidden="true"><Icon name="download" size={22} /></span>
          <h2>No downloads yet</h2>
          <p>Songs you download play here without a connection.</p>
          <button className="primary" type="button" onClick={onOpenMusic}>Open Music</button>
        </div>
      )}
    </section>
  );
}
