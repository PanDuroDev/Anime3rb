import { useEffect, useSyncExternalStore } from "react";
import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { ACCOUNT_CHANGE_EVENT, getAccountsStatus, getCurrentAccountId } from "./accounts";
import type { Anime, Episode, EpisodeData } from "./api";
import { deviceStore } from "./device-store";
import { providerIdFromUrl } from "./media-identity";
import { unframe } from "./music-api";
import { IS_IOS } from "./platform";

/* Episodes kept on this device to watch offline. Anime3rb is the one provider
   that offers its files as downloads; its free qualities only. The video is a
   file Rust (or Android's download manager) writes; what it is, and the cover,
   is kept here. Per profile. */

export type EpisodeDownloadOption = { res: number; size: number | null; link: string };

type Saved = {
  key: string;
  accountId: string;
  /** The name of the video file. */
  file: string;
  /** The title as it was, without its episode list. */
  anime: Anime;
  episode: Episode;
  res: number;
  size: number;
  cover?: Blob;
  addedAt: number;
};

export type SavedEpisode = Pick<Saved, "file" | "anime" | "episode" | "res" | "size" | "addedAt">;
export type EpisodeJob = {
  file: string;
  anime: Anime;
  episode: Episode;
  res: number;
  /** "checking" is the site's own page, open for the person to pass its check. */
  status: "waiting" | "checking" | "downloading" | "failed";
  received: number;
  total: number | null;
  error?: string;
};
export type EpisodeDownloads = { saved: SavedEpisode[]; jobs: EpisodeJob[]; ready: boolean; error: string | null };

const EMPTY: EpisodeDownloads = { saved: [], jobs: [], ready: false, error: null };
const SESSION_START = Date.now();
const transaction = deviceStore("anime3rb-episodes", "episodes");
const listeners = new Set<() => void>();
const cancelled = new Set<string>();
let state = EMPTY;
let account: string | null = null;
let loading: Promise<void> | null = null;
let swept: Promise<Set<string> | null> | null = null;
let running = false;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const keyOf = (url: string, accountId: string) => `${accountId}|${url}`;

function emit(patch: Partial<EpisodeDownloads>) {
  state = { ...state, ...patch };
  for (const listener of [...listeners]) listener();
}

/**
 * Once per start: deletes files nobody lists (a download cut off when the app
 * closed, a removed profile's) and says which listed files are still there.
 */
async function sweepFiles(): Promise<Set<string> | null> {
  try {
    const records = await transaction<Saved[]>("readonly", (store) => store.getAll() as IDBRequest<Saved[]>);
    const status = getAccountsStatus();
    const kept = status.corrupt
      ? records
      : records.filter(({ accountId }) =>
          accountId === status.current.id || status.accounts.some(({ id }) => id === accountId));
    return new Set(await invoke<string[]>("episode_files_sweep", { keep: kept.map((entry) => entry.file) }));
  } catch {
    return null;
  }
}

/** Reads this profile's episodes once; again after a profile change. */
function ready(): Promise<void> {
  const current = getCurrentAccountId();
  if (loading && account === current) return loading;
  account = current;
  state = EMPTY;
  loading = (async () => {
    try {
      const present = await (swept ??= sweepFiles());
      const records = await transaction<Saved[]>("readonly", (store) =>
        store.index("accountId").getAll(current) as IDBRequest<Saved[]>);
      if (account !== current) return;
      const saved = records
        // The sweep only knows the files from before this session.
        .filter((entry) => !present || present.has(entry.file) || entry.addedAt >= SESSION_START)
        .sort((a, b) => b.addedAt - a.addedAt)
        .map(({ file, anime, episode, res, size, addedAt }) => ({ file, anime, episode, res, size, addedAt }));
      emit({ saved, ready: true });
    } catch (error) {
      if (account === current) emit({ ready: true, error: message(error) });
    }
  })();
  return loading;
}

/** Only Anime3rb offers episodes as files. */
export const canDownloadEpisode = (url: string) => !IS_IOS && providerIdFromUrl(url) === "anime3rb";

export const episodeDownloadOptions = (url: string) =>
  invoke<EpisodeDownloadOption[]>("episode_download_options", { url });

/** A kept episode as the player's only source, or null when it isn't on the device. */
export async function downloadedEpisode(url: string): Promise<EpisodeData | null> {
  if (!canDownloadEpisode(url)) return null;
  await ready();
  const kept = state.saved.find((entry) => entry.episode.url === url);
  if (!kept) return null;
  const src = convertFileSrc(`episode/${kept.file}`, "stream");
  return {
    sources: [{
      label: `${kept.res}p`,
      res: kept.res,
      premium: false,
      src,
      target: { type: "direct", url: src },
      mime: "video/mp4",
      providerId: "anime3rb",
      serverId: "downloads",
      serverName: "On this device",
    }],
    poster: "",
    thumbs: "",
    thumbnail_page: "",
  };
}

/** Season by season, then by number. */
export const inWatchingOrder = (a: Episode, b: Episode) =>
  (a.seasonNumber ?? 0) - (b.seasonNumber ?? 0) || a.number - b.number;

/** A title made of its kept episodes, for when its page can't be reached. */
export async function downloadedAnime(url: string): Promise<Anime | null> {
  if (!canDownloadEpisode(url)) return null;
  await ready();
  const kept = state.saved.filter((entry) => entry.anime.url === url);
  if (!kept.length) return null;
  return { ...kept[0].anime, episodes: kept.map((entry) => entry.episode).sort(inWatchingOrder) };
}

/** A kept title's cover, by the address it came from. */
export async function downloadedPoster(src: string): Promise<Blob | null> {
  await ready();
  const kept = state.saved.find((entry) => entry.anime.image === src);
  if (!kept || !account) return null;
  const key = keyOf(kept.episode.url, account);
  const record = await transaction<Saved | undefined>("readonly", (store) => store.get(key) as IDBRequest<Saved | undefined>);
  return record?.cover ?? null;
}

const patchJob = (file: string, patch: Partial<EpisodeJob>) =>
  emit({ jobs: state.jobs.map((job) => (job.file === file ? { ...job, ...patch } : job)) });

/** "One Piece · Episode 5", or a movie's own name. */
export const episodeLabel = ({ anime, episode }: Pick<SavedEpisode, "anime" | "episode">) =>
  anime.kind === "movie" ? anime.name : `${anime.name} · Episode ${episode.number}`;

type AndroidStatus = { state: "checking" | "downloading" | "done" | "failed"; received?: number; total?: number; error?: string };

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Brings the file to the device and returns its size. The site's check opens in a window of its own. */
async function fetchFile(job: EpisodeJob, link: string, progress: (received: number, total?: number) => void): Promise<number> {
  const android = window.Anime3rbAndroid;
  if (!android) {
    const onProgress = new Channel<number>();
    onProgress.onmessage = (received) => progress(received);
    return invoke<number>("episode_download", { link, id: job.file, onProgress });
  }
  if (!android.startEpisodeDownload?.(link, job.file, episodeLabel(job))) throw new Error("The download could not start.");
  for (;;) {
    await wait(500);
    const status = JSON.parse(android.episodeDownloadStatus!(job.file)) as AndroidStatus;
    if (status.state === "failed") throw new Error(status.error ?? "The download failed.");
    if (status.state === "done") return invoke<number>("episode_file_check", { id: job.file });
    if (status.state === "downloading") progress(status.received ?? 0, status.total && status.total > 0 ? status.total : undefined);
  }
}

async function keep(job: EpisodeJob, accountId: string) {
  const { file, anime, episode, res } = job;
  const mine = () => account === accountId;
  // Links are signed for a few hours, so a fresh one is asked for each time.
  const option = (await episodeDownloadOptions(episode.url)).find((entry) => entry.res === res);
  if (!option) throw new Error(`Anime3rb no longer offers ${res}p for this episode.`);
  if (cancelled.has(file)) throw new Error("Cancelled");
  if (mine()) patchJob(file, { total: option.size });
  const size = await fetchFile(job, option.link, (received, total) => {
    if (mine()) patchJob(file, { status: "downloading", received, ...(total ? { total } : {}) });
  });
  // The video matters; a missing cover doesn't fail it.
  const cover = anime.image
    ? await invoke<ArrayBuffer>("image_bytes", { url: anime.image }).then((bytes) => unframe(bytes, "image")).catch(() => undefined)
    : undefined;
  const addedAt = Date.now();
  const record: Saved = { key: keyOf(episode.url, accountId), accountId, file, anime, episode, res, size, cover, addedAt };
  try {
    await transaction("readwrite", (store) => store.put(record));
  } catch (error) {
    void invoke("episode_file_remove", { id: file }).catch(() => undefined);
    throw error;
  }
  if (mine()) {
    emit({
      jobs: state.jobs.filter((entry) => entry.file !== file),
      saved: [{ file, anime, episode, res, size, addedAt }, ...state.saved.filter((entry) => entry.episode.url !== episode.url)],
    });
  }
}

/** One at a time: each may open the site's check, and the files are large. */
async function work() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const job = state.jobs.find((entry) => entry.status === "waiting");
      if (!job || !account) return;
      const accountId = account;
      patchJob(job.file, { status: "checking", received: 0, total: null, error: undefined });
      try {
        await keep(job, accountId);
      } catch (error) {
        if (account === accountId) {
          if (cancelled.has(job.file)) emit({ jobs: state.jobs.filter((entry) => entry.file !== job.file) });
          else patchJob(job.file, { status: "failed", error: message(error) });
        }
      } finally {
        cancelled.delete(job.file);
      }
    }
  } finally {
    running = false;
  }
}

/** Downloads an episode in one of the free qualities, or tries a failed one again. */
export async function downloadEpisode(anime: Anime, episode: Episode, res: number) {
  if (!canDownloadEpisode(episode.url)) return;
  await ready();
  if (state.saved.some((entry) => entry.episode.url === episode.url)) return;
  const known = state.jobs.find((job) => job.episode.url === episode.url);
  if (known && known.status !== "failed") return;
  const job: EpisodeJob = {
    file: crypto.randomUUID(),
    anime: { ...anime, episodes: [], seasons: undefined, related: undefined },
    episode,
    res,
    status: "waiting",
    received: 0,
    total: null,
  };
  emit({ jobs: [...state.jobs.filter((entry) => entry !== known), job] });
  // Asks the system not to clear the list of downloads when space runs low.
  void globalThis.navigator?.storage?.persist?.().catch(() => undefined);
  await work();
}

/** Stops a download, or takes a waiting or failed one off the list. */
export function cancelEpisode(file: string) {
  const job = state.jobs.find((entry) => entry.file === file);
  if (!job) return;
  if (job.status === "waiting" || job.status === "failed") {
    emit({ jobs: state.jobs.filter((entry) => entry !== job) });
    return;
  }
  cancelled.add(file);
  if (window.Anime3rbAndroid?.cancelEpisodeDownload) window.Anime3rbAndroid.cancelEpisodeDownload(file);
  else void invoke("episode_download_cancel", { id: file }).catch(() => undefined);
}

export async function removeEpisode(entry: SavedEpisode) {
  const key = keyOf(entry.episode.url, getCurrentAccountId());
  await invoke("episode_file_remove", { id: entry.file });
  await transaction("readwrite", (store) => store.delete(key));
  emit({ saved: state.saved.filter(({ file }) => file !== entry.file) });
}

if (typeof window !== "undefined") {
  window.addEventListener(ACCOUNT_CHANGE_EVENT, () => {
    if (loading && account !== getCurrentAccountId()) void ready();
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useEpisodeDownloads(): EpisodeDownloads {
  useEffect(() => {
    void ready();
  }, []);
  return useSyncExternalStore(subscribe, () => state, () => state);
}
