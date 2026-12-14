import { useMemo } from "react";
import { englishEpisodeName, englishOr } from "../lib/english-text";
import { formatTime, readProgress } from "../lib/api";
import { watchedHistoryEntries } from "../lib/watched-history";
import { Img } from "../components/Img";
import { Icon } from "../components/Icon";

type HistoryScreenProps = {
  onOpenEpisode: (animeUrl: string, episodeNumber: number) => void;
  /** Rows from other providers open their title page instead. */
  onOpenTitle?: (titleUrl: string) => void;
  onBrowse?: () => void;
};

function formatActivity(timestamp: number): { label: string; dateTime?: string } {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return { label: "Date unavailable" };

  try {
    return {
      label: new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date),
      dateTime: date.toISOString(),
    };
  } catch {
    return { label: "Date unavailable" };
  }
}

export default function HistoryScreen({ onOpenEpisode, onOpenTitle, onBrowse }: HistoryScreenProps) {
  const entries = useMemo(() => watchedHistoryEntries(readProgress()), []);
  const countLabel = entries.length === 1 ? "1 episode" : `${entries.length} episodes`;

  return (
    <section className="history-page" aria-labelledby="history-title">
      <header className="history-header library-section-head">
        <div className="history-heading-copy library-heading-copy">
          <h1 id="history-title">Watch history</h1>
        </div>
        {entries.length > 0 && (
          <span className="count library-count" aria-live="polite" aria-atomic="true">{countLabel}</span>
        )}
      </header>

      {entries.length === 0 ? (
        <div className="empty-state history-empty" role="status">
          <span className="empty-state-mark" aria-hidden="true"><Icon name="history" size={22} /></span>
          <h2>No watch history yet</h2>
          <p>Episodes you watch show up here.</p>
          {onBrowse && <button className="primary" type="button" onClick={onBrowse}>Browse anime</button>}
        </div>
      ) : (
        <ul className="history-list" aria-label="Saved episode history">
          {entries.map((entry, index) => {
            const animeName = englishOr(entry.anime, "Unknown anime");
            const episodeName = entry.episodeNumber
              ? englishEpisodeName(entry.name, entry.episodeNumber)
              : englishOr(entry.name, "Unknown episode");
            const titleUrl = !entry.animeUrl && entry.providerId !== "legacy" ? entry.mediaUrl : undefined;
            const canOpen = Boolean((entry.animeUrl && entry.episodeNumber) || (titleUrl && onOpenTitle));
            const activity = formatActivity(entry.at);
            const status = entry.completed
              ? "Watched"
              : entry.manualWatched === false
                ? "Marked unwatched"
                : "In progress";
            // Only a partly watched episode with a known length gets a caption.
            const progressText = entry.duration > 0 && !entry.completed
              ? `${formatTime(entry.time)} of ${formatTime(entry.duration)}`
              : null;

            return (
              <li className="history-item" key={`${entry.url}:${entry.at}:${index}`}>
                <button
                  className="history-item-open"
                  type="button"
                  disabled={!canOpen}
                  aria-label={`Open ${episodeName} from ${animeName}`}
                  onClick={() => {
                    if (entry.animeUrl && entry.episodeNumber) {
                      onOpenEpisode(entry.animeUrl, entry.episodeNumber);
                    } else if (titleUrl && onOpenTitle) {
                      onOpenTitle(titleUrl);
                    }
                  }}
                >
                  <span className="history-art">
                    <Img src={entry.image || undefined} alt="" />
                  </span>
                  <span className="history-copy">
                    <span className="history-anime">{animeName}</span>
                    <span className="history-episode">{episodeName}</span>
                    <span className="history-meta">
                      <span className={`history-status status-badge${entry.completed ? " is-complete state-success" : ""}`}>
                        {status}
                      </span>
                      {activity.dateTime ? (
                        <time dateTime={activity.dateTime}>{activity.label}</time>
                      ) : (
                        <span>{activity.label}</span>
                      )}
                    </span>
                    <span
                      className="history-progress"
                      role="progressbar"
                      aria-label={`Playback progress for ${episodeName}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={entry.progressPercent}
                    >
                      <i style={{ width: `${entry.progressPercent}%` }} />
                    </span>
                    {progressText && (
                      <span className="history-progress-caption">{progressText}</span>
                    )}
                  </span>
                  <span className="history-open-label" aria-hidden="true">
                    <Icon name="play" size={14} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
