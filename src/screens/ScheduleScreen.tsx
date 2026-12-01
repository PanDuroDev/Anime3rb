import { useCallback, useMemo, useState } from "react";
import { animeSchedule as fetchAnimeSchedule, type AnimeSchedule } from "../lib/api";
import type { PersonalLibraryRecord } from "../lib/personal-library";
import { usePersonalLibrary } from "../lib/use-personal-library";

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
        <span className="schedule-entry-name">{item.name}</span>
        <span className="schedule-entry-action">{expanded ? "Hide dates" : "Show dates"}</span>
      </button>
      {expanded && (
        <div className="schedule-entry-content" aria-live="polite">
          {state.status === "loading" && (
            <p className="schedule-state" role="status">Loading release dates…</p>
          )}
          {state.status === "error" && (
            <div className="schedule-state schedule-error" role="alert">
              <p>{state.message}</p>
              <button className="ghost" type="button" onClick={load}>Retry</button>
            </div>
          )}
          {state.status === "success" && !state.data.matched && (
            <p className="schedule-state">No verified release schedule is available for this title.</p>
          )}
          {state.status === "success" && state.data.matched && state.data.episodes.length === 0 && (
            <p className="schedule-state">No upcoming episode dates are currently listed.</p>
          )}
          {state.status === "success" && state.data.matched && state.data.episodes.length > 0 && (
            <>
              <ol className="schedule-episodes">
                {state.data.episodes.map((episode) => (
                  <li className="schedule-episode" key={episode.id}>
                    <time className="schedule-episode-date" dateTime={episode.airDate}>
                      {formatAirDate(episode.airDate)}
                    </time>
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
      <div className="section-head">
        <h1 id="schedule-heading">Upcoming releases</h1>
        <span className="count">{items.length}</span>
      </div>
      <p className="schedule-intro">
        Check the listed release dates for anime in your Watchlist. Dates are shown by calendar day only;
        the source does not provide an exact broadcast time or time zone.
      </p>
      {items.length ? (
        <div className="schedule-list">
          {items.map((item) => <ScheduleEntry key={item.url} item={item} />)}
        </div>
      ) : (
        <div className="empty-state schedule-empty">
          <h2>Your Watchlist is empty</h2>
          <p>Save anime to your Watchlist to see any upcoming episode dates reported by the schedule source.</p>
          <button className="primary" type="button" onClick={onBrowse}>Browse anime</button>
        </div>
      )}
    </section>
  );
}
