import { useCallback, useEffect, useRef, useState } from "react";
import {
  anime as fetchAnime,
  animeMetadata as fetchAnimeMetadata,
  fillerClassifications as fetchFillerClassifications,
  type Anime,
} from "../lib/api";
import { downloadedAnime } from "../lib/episode-downloads";
import { createLatestRequest, type RequestState } from "../lib/request-lifecycle";

/** Without a connection, a title still opens with the episodes kept on this device. */
async function loadAnime(url: string): Promise<Anime> {
  if (navigator.onLine === false) {
    const kept = await downloadedAnime(url);
    if (kept) return kept;
  }
  try {
    return await fetchAnime(url);
  } catch (error) {
    const kept = await downloadedAnime(url);
    if (kept) return kept;
    throw error;
  }
}

export function useAnimeRequest(url: string) {
  const requests = useRef(createLatestRequest<Anime>());
  const requestVersion = useRef(0);
  const [result, setResult] = useState<{ url: string; state: RequestState<Anime> }>({
    url,
    state: { status: "loading" },
  });
  const load = useCallback(() => loadAnime(url), [url]);
  const start = useCallback(() => {
    const version = ++requestVersion.current;
    const publish = (state: RequestState<Anime>) => {
      setResult({ url, state });
      if (state.status !== "success") return;

      const loaded = state.data;
      if (loaded.kind === "movie") return;
      // Classifications and details are supplemental: they must never delay the episodes,
      // and either one failing must not replace them.
      const enrich = (add: (data: Anime) => Anime) => {
        if (version !== requestVersion.current) return;
        setResult((current) => (
          current.url === url && current.state.status === "success" && current.state.data.url === url
            ? { ...current, state: { status: "success", data: add(current.state.data) } }
            : current
        ));
      };
      fetchFillerClassifications(url, loaded.name).then((fillers) => enrich((data) => ({
        ...data,
        episodes: data.episodes.map((item) => ({ ...item, filler: fillers[item.number] })),
      })), () => {});
      fetchAnimeMetadata(url, loaded.name).then((metadata) => {
        if (metadata) enrich((data) => ({ ...data, metadata }));
      }, () => {});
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
