import { useCallback, useState } from "react";
import { animeSchedule as fetchAnimeSchedule, type AnimeSchedule } from "../lib/api";
import type { PersonalLibraryRecord } from "../lib/personal-library";
import { useWatchlist } from "../lib/use-personal-library";
import { Icon } from "../ui/Icon";
import { Img } from "../components/Img";
import { countOf, errorText } from "../lib/text";
import { BrowseButton, EmptyState } from "../ui/EmptyState";
import { PageHeader } from "../ui/Heading";

type LoadState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "success"; data: AnimeSchedule };

function localDateKey(): string {
  const now = new Date();
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatAirDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const days = Math.round((date.getTime() - today.getTime()) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  }).format(date);
}

/** One line under the title once the dates are known. */
function scheduleSummary(state: LoadState): string {
  if (state.status === "loading") return "Loading dates…";
  if (state.status === "error") return "Dates could not be loaded";
  if (state.status !== "success") return "Show dates";
  if (!state.data.matched) return "No schedule";
  const next = state.data.episodes[0];
  return next ? `Next: ${formatAirDate(next.airDate)}` : "No upcoming episodes";
}

function ScheduleEntry({ item }: { item: PersonalLibraryRecord }) {
  const [expanded, setExpanded] = useState(false);
  const [state, setState] = useState<LoadState>({ status: "idle" });

  const load = useCallback(() => {
    setState({ status: "loading" });
    void fetchAnimeSchedule(item.url, item.name, localDateKey())
      .then((data) => setState({ status: "success", data }))
      .catch((error: unknown) => setState({
        status: "error",
        message: errorText(error, "Unable to load release dates."),
      }));
  }, [item.name, item.url]);

  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (next && state.status === "idle") load();
  };

  return (
    <li className="library-row schedule-entry">
      <button
        className="library-row-button"
        type="button"
        aria-expanded={expanded}
        aria-label={`${expanded ? "Hide" : "Show"} release dates for ${item.name}`}
        onClick={toggle}
      >
        <span className="library-row-art"><Img src={item.image || undefined} alt="" /></span>
        <span className="library-row-copy">
          <span className="library-row-title" dir="auto">{item.name}</span>
          <span className="library-row-detail">{scheduleSummary(state)}</span>
        </span>
        <span className="schedule-chevron" aria-hidden="true"><Icon name="chevron-down" size={16} /></span>
      </button>
      {expanded && (
        <div className="schedule-entry-content" aria-live="polite">
          {state.status === "loading" && (
            <div className="schedule-loading-lines" role="status" aria-label="Loading release dates">
              <span />
              <span />
            </div>
          )}
          {state.status === "error" && (
            <div className="schedule-feedback" role="alert">
              <Icon name="warning" size={16} />
              <p>{state.message}</p>
              <button className="schedule-retry" type="button" onClick={load}>Retry</button>
            </div>
          )}
          {state.status === "success" && state.data.episodes.length === 0 && (
            <div className="schedule-feedback" role="status">
              <p>
                {state.data.matched
                  ? "No upcoming episode dates are currently listed."
                  : "No verified release schedule is available for this title."}
              </p>
            </div>
          )}
          {state.status === "success" && state.data.matched && state.data.episodes.length > 0 && (
            <>
              <ol className="schedule-episodes">
                {state.data.episodes.map((episode) => (
                  <li className="schedule-episode" key={episode.id}>
                    <span className="schedule-episode-detail">
                      <strong>{episode.number === null ? "Episode" : `Episode ${episode.number}`}</strong>
                      {episode.title && <span dir="auto">{episode.title}</span>}
                    </span>
                    <time className="schedule-episode-when" dateTime={episode.airDate}>
                      {formatAirDate(episode.airDate)}
                    </time>
                  </li>
                ))}
              </ol>
              {state.data.providerUrl && (
                <a className="schedule-source" href={state.data.providerUrl} target="_blank" rel="noreferrer">
                  Source: Kitsu
                </a>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}

export default function ScheduleScreen({ onBrowse }: { onBrowse: () => void }) {
  const items = useWatchlist();

  return (
    <section className="results schedule-page" aria-labelledby="schedule-heading">
      <PageHeader id="schedule-heading" title="Upcoming releases" count={items.length > 0 && countOf(items.length, "title")} />
      <p className="schedule-intro">
        Upcoming episodes from your Watchlist. Dates only, no air times.
      </p>
      {items.length ? (
        <ul className="library-list schedule-list">
          {items.map((item) => <ScheduleEntry key={item.url} item={item} />)}
        </ul>
      ) : (
        <EmptyState icon="calendar" title="Your Watchlist is empty" actions={<BrowseButton onClick={onBrowse} />}>
          Save anime to your Watchlist to see upcoming episodes.
        </EmptyState>
      )}
    </section>
  );
}
