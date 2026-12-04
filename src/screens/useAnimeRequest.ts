import { useCallback, useEffect, useRef, useState } from "react";
import {
  anime as fetchAnime,
  animeMetadata as fetchAnimeMetadata,
  fillerClassifications as fetchFillerClassifications,
  type Anime,
} from "../lib/api";
import { createLatestRequest, type RequestState } from "../lib/request-lifecycle";

export function useAnimeRequest(url: string) {
  const requests = useRef(createLatestRequest<Anime>());
  const requestVersion = useRef(0);
  const [result, setResult] = useState<{ url: string; state: RequestState<Anime> }>({
    url,
    state: { status: "loading" },
  });
  const load = useCallback(() => fetchAnime(url), [url]);
  const start = useCallback(() => {
    const version = ++requestVersion.current;
    const publish = (state: RequestState<Anime>) => {
      setResult({ url, state });
      if (state.status !== "success") return;

      const loaded = state.data;
      if (loaded.kind && loaded.kind !== "anime") return;
      // Classifications are supplemental: they must never delay the anime/episode data UI.
      // Both enrichments are optional and run independently of the base anime request.
      // A failure in either provider must not replace the usable title/episode data.
      void fetchFillerClassifications(url, loaded.name)
        .then((classifications) => {
          if (version !== requestVersion.current) return;
          setResult((current) => {
            if (
              current.url !== url ||
              current.state.status !== "success" ||
              current.state.data.url !== url
            ) {
              return current;
            }
            return {
              ...current,
              state: {
                status: "success",
                data: {
                  ...current.state.data,
                  episodes: current.state.data.episodes.map((item) => ({
                    ...item,
                    filler: classifications[item.number],
                  })),
                },
              },
            };
          });
        })
        .catch(() => {});

      void fetchAnimeMetadata(url, loaded.name)
        .then((metadata) => {
          if (version !== requestVersion.current || !metadata) return;
          setResult((current) => {
            if (
              current.url !== url ||
              current.state.status !== "success" ||
              current.state.data.url !== url
            ) {
              return current;
            }
            return {
              ...current,
              state: {
                status: "success",
                data: {
                  ...current.state.data,
                  metadata,
                },
              },
            };
          });
        })
        .catch(() => {});
    };

    void requests.current.run(load, publish);
  }, [load, url]);

  useEffect(() => {
    start();
    return () => {
      requestVersion.current += 1;
      requests.current.cancel();
    };
  }, [start]);

  const state: RequestState<Anime> =
    result.url === url ? result.state : { status: "loading" };

  return { state, retry: start };
}
