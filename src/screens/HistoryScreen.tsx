import { useMemo } from "react";
import { englishEpisodeName, englishOr } from "../lib/english-text";
import { formatTime, readProgress } from "../lib/api";
import { watchedHistoryEntries, type WatchedHistoryEntry } from "../lib/watched-history";
import { Img } from "../components/Img";
import { countOf } from "../lib/text";
import { BrowseButton, EmptyState } from "../ui/EmptyState";
import { PageHeader } from "../ui/Heading";
import { Icon } from "../ui/Icon";
import { ProgressBar } from "../ui/Poster";

type HistoryScreenProps = {
  onOpenEpisode: (animeUrl: string, episodeNumber: number) => void;
  /** Rows from other providers open their title page instead. */
  onOpenTitle?: (titleUrl: string) => void;
  onBrowse?: () => void;
};

const DAY = 86_400_000;
const startOfDay = (value: number) => new Date(value).setHours(0, 0, 0, 0);

/** The heading an episode is listed under: recent days by name, then months. */
function periodLabel(timestamp: number, now: number): string {
  if (!Number.isFinite(new Date(timestamp).getTime())) return "Date unavailable";
  // Rounded, because a day with a clock change is not exactly 24 hours.
  const days = Math.round((startOfDay(now) - startOfDay(timestamp)) / DAY);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days <= 7) return "Previous 7 days";
  return new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(timestamp);
}

/** The heading already names today and yesterday, so those rows show only the time. */
function activityLabel(timestamp: number, period: string): string {
  return new Intl.DateTimeFormat(undefined, {
    ...(period === "Today" || period === "Yesterday" ? {} : { month: "short", day: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  }).format(timestamp);
}

/** Entries arrive newest first, so each period is one unbroken run. */
function groupByPeriod(entries: WatchedHistoryEntry[]) {
  const now = Date.now();
  const groups: { label: string; entries: WatchedHistoryEntry[] }[] = [];
  for (const entry of entries) {
    const label = periodLabel(entry.at, now);
    const last = groups[groups.length - 1];
    if (last?.label === label) last.entries.push(entry);
    else groups.push({ label, entries: [entry] });
  }
  return groups;
}

export default function HistoryScreen({ onOpenEpisode, onOpenTitle, onBrowse }: HistoryScreenProps) {
  const entries = useMemo(() => watchedHistoryEntries(readProgress()), []);
  const groups = useMemo(() => groupByPeriod(entries), [entries]);

  return (
    <section className="history-page" aria-labelledby="history-title">
      <PageHeader id="history-title" title="Watch history" count={entries.length > 0 && countOf(entries.length, "episode")} />

      {entries.length === 0 ? (
        <EmptyState icon="history" title="No watch history yet" actions={onBrowse && <BrowseButton onClick={onBrowse} />}>
          Episodes you watch show up here.
        </EmptyState>
      ) : (
        groups.map((group, groupIndex) => (
          <section className="library-group" key={`${group.label}:${groupIndex}`} aria-labelledby={`history-group-${groupIndex}`}>
            <h2 className="library-group-title" id={`history-group-${groupIndex}`}>{group.label}</h2>
            <ul className="library-list history-list">
              {group.entries.map((entry, index) => {
                const animeName = englishOr(entry.anime, "Unknown anime", entry.providerId);
                const episodeName = entry.episodeNumber
                  ? englishEpisodeName(entry.name, entry.episodeNumber, entry.providerId)
                  : englishOr(entry.name, "Unknown episode", entry.providerId);
                const titleUrl = !entry.animeUrl && entry.providerId !== "legacy" ? entry.mediaUrl : undefined;
                const canOpen = Boolean((entry.animeUrl && entry.episodeNumber) || (titleUrl && onOpenTitle));
                const dated = Number.isFinite(new Date(entry.at).getTime());
                const status = entry.completed
                  ? "Watched"
                  : entry.manualWatched === false
                    ? "Marked unwatched"
                    : "In progress";

                return (
                  <li className="library-row" key={`${entry.url}:${entry.at}:${index}`}>
                    <button
                      className="library-row-button"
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
                      <span className="library-row-art">
                        <Img src={entry.image || undefined} alt="" />
                      </span>
                      <span className="library-row-copy">
                        <span className="library-row-title" dir="auto">{animeName}</span>
                        <span className="library-row-detail">
                          <span dir="auto">{episodeName}</span>
                          <span className={entry.completed ? undefined : "history-state"}> · <span>{status}</span></span>
                          {/* Only a partly watched episode with a known length shows its position. */}
                          {!entry.completed && entry.duration > 0 && (
                            <> · <span>{formatTime(entry.time)} of {formatTime(entry.duration)}</span></>
                          )}
                        </span>
                        {!entry.completed && <ProgressBar label={`Playback progress for ${episodeName}`} percent={entry.progressPercent} />}
                      </span>
                      <span className="history-side">
                        {dated && (
                          <time className="history-time" dateTime={new Date(entry.at).toISOString()}>
                            {activityLabel(entry.at, group.label)}
                          </time>
                        )}
                        <span className="history-play" aria-hidden="true"><Icon name="play" size={14} /></span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </section>
  );
}
