import { useCallback, useMemo, useState } from "react";
import { animeSchedule as fetchAnimeSchedule, type AnimeSchedule } from "../lib/api";
import type { PersonalLibraryRecord } from "../lib/personal-library";
import { usePersonalLibrary } from "../lib/use-personal-library";
import { Icon } from "../components/Icon";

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
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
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
        message: error instanceof Error ? error.message : "Unable to load release dates.",
      }));
  }, [item.name, item.url]);

  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (next && state.status === "idle") load();
  };

  return (
    <article className="schedule-entry">
      <button
        className="schedule-entry-toggle"
        type="button"
        aria-expanded={expanded}
        aria-label={`${expanded ? "Hide" : "Show"} release dates for ${item.name}`}
        onClick={toggle}
      >
        <span className="schedule-entry-mark" aria-hidden="true"><Icon name="calendar" size={16} /></span>
        <span className="schedule-entry-copy">
          <span className="schedule-entry-name" dir="auto">{item.name}</span>
          <span className="schedule-entry-meta">Saved to your Watchlist</span>
        </span>
        <span className="schedule-entry-action">
          <span>{expanded ? "Hide dates" : "Show dates"}</span>
          <span className="schedule-entry-chevron" aria-hidden="true"><Icon name="chevron-down" size={16} /></span>
        </span>
      </button>
      {expanded && (
        <div className="schedule-entry-content" aria-live="polite">
          {state.status === "loading" && (
            <div className="schedule-feedback is-loading" role="status" aria-live="polite">
              <span className="schedule-feedback-mark" aria-hidden="true"><Icon name="refresh" size={16} /></span>
              <div className="schedule-feedback-copy">
                <strong>Loading release dates</strong>
                <p>Checking the schedule source…</p>
              </div>
              <div className="schedule-loading-lines" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            </div>
          )}
          {state.status === "error" && (
            <div className="schedule-feedback is-error state-error" role="alert">
              <span className="schedule-feedback-mark" aria-hidden="true"><Icon name="warning" size={18} /></span>
              <div className="schedule-feedback-copy">
                <strong>Could not load release dates</strong>
                <p>{state.message}</p>
              </div>
              <button className="schedule-retry" type="button" onClick={load}>Retry</button>
            </div>
          )}
          {state.status === "success" && !state.data.matched && (
            <div className="schedule-feedback is-empty" role="status">
              <span className="schedule-feedback-mark" aria-hidden="true"><Icon name="calendar" size={18} /></span>
              <div className="schedule-feedback-copy">
                <strong>No verified schedule</strong>
                <p>No verified release schedule is available for this title.</p>
              </div>
            </div>
          )}
          {state.status === "success" && state.data.matched && state.data.episodes.length === 0 && (
            <div className="schedule-feedback is-empty" role="status">
              <span className="schedule-feedback-mark" aria-hidden="true"><Icon name="calendar" size={18} /></span>
              <div className="schedule-feedback-copy">
                <strong>No upcoming episodes</strong>
                <p>No upcoming episode dates are currently listed.</p>
              </div>
            </div>
          )}
          {state.status === "success" && state.data.matched && state.data.episodes.length > 0 && (
            <>
              <ol className="schedule-episodes">
                {state.data.episodes.map((episode) => (
                  <li className="schedule-episode" key={episode.id}>
                    <div className="schedule-episode-date-wrap">
                      <span className="schedule-episode-date-label">Release date</span>
                      <time className="schedule-episode-date" dateTime={episode.airDate}>
                        {formatAirDate(episode.airDate)}
                      </time>
                    </div>
                    <div className="schedule-episode-detail">
                      <strong>
                        {episode.number === null ? "Episode" : `Episode ${episode.number}`}
                      </strong>
                      {episode.title && <span>{episode.title}</span>}
                    </div>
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
    </article>
  );
}

export default function ScheduleScreen({ onBrowse }: { onBrowse: () => void }) {
  const library = usePersonalLibrary();
  const items = useMemo(() => library.entries
    .filter((entry) => entry.lists.includes("watchlist"))
    .sort((left, right) => right.addedAt - left.addedAt), [library.entries]);

  return (
    <section className="results schedule-page" aria-labelledby="schedule-heading">
      <header className="schedule-heading">
        <div className="schedule-heading-row library-section-head">
          <h1 id="schedule-heading">Upcoming releases</h1>
          {items.length > 0 && (
            <span className="count library-count">{items.length === 1 ? "1 title" : `${items.length} titles`}</span>
          )}
        </div>
      </header>
      <p className="schedule-intro">
        Upcoming episodes from your Watchlist. Dates only, no air times.
      </p>
      {items.length ? (
        <div className="schedule-list">
          {items.map((item) => <ScheduleEntry key={item.url} item={item} />)}
        </div>
      ) : (
        <div className="empty-state schedule-empty">
          <span className="empty-state-mark" aria-hidden="true"><Icon name="calendar" size={22} /></span>
          <h2>Your Watchlist is empty</h2>
          <p>Save anime to your Watchlist to see upcoming episodes.</p>
          <button className="primary" type="button" onClick={onBrowse}>Browse anime</button>
        </div>
      )}
    </section>
  );
}
