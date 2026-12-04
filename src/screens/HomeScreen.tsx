import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { home as fetchHome, readProgress, removeProgress } from "../lib/api";
import type { Card, Home, Progress } from "../lib/api";
import { createLatestRequest, type RequestState } from "../lib/request-lifecycle";
import {
  latestContinueWatchingProgress,
  progressEntriesForAnime,
} from "../lib/continue-watching";
import { animeUrlForEpisode as animeUrlFor, episodeNumber } from "../lib/episode-url";
import { ErrorState, HomeSkeleton, Rail } from "../components/Catalog";

export default function HomeScreen({ open, resume }: { open: (url: string) => void; resume: (url: string, play: number) => void }) {
  const requests = useRef(createLatestRequest<Home>());
  const [state, setState] = useState<RequestState<Home>>({ status: "loading" });
  const [history, setHistory] = useState<Progress[]>(() => readProgress());
  const seen = useMemo(() => new Map(history.map((item) => [item.url, item])), [history]);
  const removeFromHistory = (item: Card) => {
    // A grouped anime card represents every saved episode for that anime.
    // Remove all of them together so an older episode cannot reappear as a fallback.
    const removed = progressEntriesForAnime(history, item.url);
    const urlsToRemove = new Set(removed.map((entry) => entry.url));
    if (!urlsToRemove.size) urlsToRemove.add(item.url);
    urlsToRemove.forEach(removeProgress);
    setHistory((current) => current.filter((entry) => !urlsToRemove.has(entry.url)));
  };
  const watching = useMemo<Card[]>(
    () =>
      latestContinueWatchingProgress(history).map((item) => ({
        name: item.anime,
        url: item.url,
        image: item.image,
        episode: episodeNumber(item.url),
        providerId: item.providerId,
        mediaId: item.mediaId,
        canonicalWorkId: item.canonicalWorkId,
        playbackItemId: item.playbackItemId,
      })),
    [history]
  );
  const load = useCallback(() => fetchHome(), []);
  const publish = useCallback((next: RequestState<Home>) => setState(next), []);
  const retry = useCallback(() => {
    void requests.current.run(load, publish);
  }, [load, publish]);

  useEffect(() => {
    void requests.current.run(load, publish);
    return () => requests.current.cancel();
  }, [load, publish]);

  return (
    <div className="home-page">
      <header className="catalog-page-heading">
        <h1>Home</h1>
      </header>
      {/* Local Continue watching stays independent from remote catalog request state. */}
      {watching.length > 0 && (
        <Rail
          title="Continue watching"
          items={watching}
          progress={seen}
          open={(item) => {
            if (!item.providerId || item.providerId === "anime3rb") {
              resume(animeUrlFor(item.url), episodeNumber(item.url));
            }
          }}
          onRemove={removeFromHistory}
        />
      )}
      {state.status === "error" ? (
        <ErrorState message={state.message} onRetry={retry} />
      ) : state.status === "loading" ? (
        <HomeSkeleton />
      ) : (
        <>
          {state.data.warnings?.length ? (
            <div className="home-warning" role="status">
              <strong>Some catalog pages could not be loaded.</strong>
              <span>Showing available results. {state.data.warnings.join(" ")}</span>
            </div>
          ) : null}
          {state.data.rails.map((rail) => (
            <Rail key={rail.title} title={rail.title} items={rail.items} open={(item) => open(item.url)} />
          ))}
        </>
      )}
    </div>
  );
}
