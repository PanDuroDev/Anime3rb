import { useEffect, useSyncExternalStore } from "react";
import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { ACCOUNT_CHANGE_EVENT, getCurrentAccountId, keptProfileIds } from "./accounts";
import type { Anime, Episode, EpisodeData } from "./api";
import { mediaIdentityFromUrl, providerIdFromUrl, sameMediaIdentity } from "./media-identity";
import { unframe } from "./music-api";
import { currentProviderUrl } from "./provider-definitions";
import { keptStreamUrl } from "./cno-media-loader";
import { IS_IOS } from "./platform";
import { episodeRecords as transaction } from "./profile-downloads";

/* Episodes kept on this device to watch offline. Anime3rb has download links of
   its own, behind its browser check; only its free qualities are offered. The
   other providers' episodes come from the servers the player uses, through
   Rust. The video is a file Rust (or Android's download manager) writes; what
   it is, and the cover, is kept here. Per profile. */

/** `res` is 0 when no server names its quality. Only Anime3rb has a `link`. */
export type EpisodeDownloadOption = { res: number; size: number | null; link: string };

/** A whole MP4 file, or a stream kept with a playlist of its segments. */
type FileKind = "mp4" | "stream";

type Saved = {
  /** Made from the episode's address that day, so it keeps the host of a site that moved since. */
  key: string;
  accountId: string;
  /** The name of the video file. */
  file: string;
  /** The title as it was, without its episode list. */
  anime: Anime;
  episode: Episode;
  res: number;
  size: number;
  /** Missing on episodes kept before streams were. */
  kind?: FileKind;
  cover?: Blob;
  addedAt: number;
};

export type SavedEpisode = Pick<Saved, "key" | "file" | "anime" | "episode" | "res" | "size" | "kind" | "addedAt">;
export type EpisodeJob = {
  file: string;
  anime: Anime;
  episode: Episode;
  res: number;
  /** "checking" is the site's own page, open for the person to pass its check; "finding" looks for a server. */
  status: "waiting" | "checking" | "finding" | "downloading" | "failed";
  received: number;
  total: number | null;
  error?: string;
};
export type EpisodeDownloads = { saved: SavedEpisode[]; jobs: EpisodeJob[]; ready: boolean; error: string | null };

const EMPTY: EpisodeDownloads = { saved: [], jobs: [], ready: false, error: null };
const SESSION_START = Date.now();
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

/** A kept episode with links to where its site is now; a later download would not match it otherwise. */
function asSaved({ key, file, anime, episode, res, size, kind, addedAt }: Saved): SavedEpisode {
  const { playbackItem } = anime;
  return {
    key, file, res, size, kind, addedAt,
    anime: {
      ...anime,
      url: currentProviderUrl(anime.url),
      image: currentProviderUrl(anime.image),
      ...(playbackItem ? { playbackItem: { ...playbackItem, url: currentProviderUrl(playbackItem.url) } } : {}),
    },
    episode: { ...episode, url: currentProviderUrl(episode.url) },
  };
}

/**
 * Once per start: deletes files nobody lists (a download cut off when the app
 * closed, a removed profile's) and says which listed files are still there.
 */
async function sweepFiles(): Promise<Set<string> | null> {
  try {
    const records = await transaction<Saved[]>("readonly", (store) => store.getAll() as IDBRequest<Saved[]>);
    const profiles = keptProfileIds();
    const kept = profiles ? records.filter(({ accountId }) => profiles.has(accountId)) : records;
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
        .map(asSaved);
      emit({ saved, ready: true });
    } catch (error) {
      if (account === current) emit({ ready: true, error: message(error) });
    }
  })();
  return loading;
}

/** CNo is missing: it only has other sites' players, which give no file. */
const DOWNLOAD_PROVIDERS = new Set(["anime3rb", "topcinema", "akwam", "arabseed", "wyn"]);

export const canDownloadEpisode = (url: string) => !IS_IOS && DOWNLOAD_PROVIDERS.has(providerIdFromUrl(url) ?? "");

export const episodeDownloadOptions = (url: string) =>
  invoke<EpisodeDownloadOption[]>("episode_download_options", { url, provider: providerIdFromUrl(url) });

/** "720p", or a name for a file whose quality no one says. */
export const qualityLabel = (res: number) => (res ? `${res}p` : "Original quality");

/** A kept episode as the player's only source, or null when it isn't on the device. */
export async function downloadedEpisode(address: string): Promise<EpisodeData | null> {
  const url = currentProviderUrl(address);
  if (!canDownloadEpisode(url)) return null;
  await ready();
  const kept = state.saved.find((entry) => entry.episode.url === url);
  if (!kept) return null;
  const isStream = kept.kind === "stream";
  const src = isStream ? keptStreamUrl(kept.file) : convertFileSrc(`episode/${kept.file}`, "stream");
  return {
    sources: [{
      label: qualityLabel(kept.res),
      res: kept.res || null,
      premium: false,
      src,
      target: { type: "direct", url: src },
      mime: isStream ? "application/vnd.apple.mpegurl" : "video/mp4",
      providerId: providerIdFromUrl(url) ?? "anime3rb",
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
  // Providers write one title's address in more than one way.
  const wanted = mediaIdentityFromUrl(url);
  const kept = state.saved.filter((entry) =>
    entry.anime.url === url || sameMediaIdentity(mediaIdentityFromUrl(entry.anime.url), wanted));
  if (!kept.length) return null;
  return { ...kept[0].anime, episodes: kept.map((entry) => entry.episode).sort(inWatchingOrder) };
}

/** A kept title's cover, by the address it came from. */
export async function downloadedPoster(src: string): Promise<Blob | null> {
  await ready();
  const image = currentProviderUrl(src);
  const kept = state.saved.find((entry) => entry.anime.image === image);
  if (!kept) return null;
  const record = await transaction<Saved | undefined>("readonly", (store) => store.get(kept.key) as IDBRequest<Saved | undefined>);
  return record?.cover ?? null;
}

const patchJob = (file: string, patch: Partial<EpisodeJob>) =>
  emit({ jobs: state.jobs.map((job) => (job.file === file ? { ...job, ...patch } : job)) });

/** "One Piece · Episode 5", or a movie's own name. */
export const episodeLabel = ({ anime, episode }: Pick<SavedEpisode, "anime" | "episode">) =>
  anime.kind === "movie" ? anime.name : `${anime.name} · Episode ${episode.number}`;

type AndroidStatus = { state: "checking" | "downloading" | "done" | "failed"; received?: number; total?: number; error?: string };

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

type Fetched = { size: number; kind: FileKind };

/** Every provider but Anime3rb: Rust finds a server with the quality and keeps its video. */
function fetchFromServers(job: EpisodeJob, progress: (received: number, total?: number) => void): Promise<Fetched> {
  const onProgress = new Channel<{ received: number; total: number | null }>();
  onProgress.onmessage = ({ received, total }) => progress(received, total ?? undefined);
  const { url } = job.episode;
  return invoke<Fetched>("episode_save", { url, provider: providerIdFromUrl(url), res: job.res, id: job.file, onProgress });
}

async function fetchFromAnime3rb(job: EpisodeJob, progress: (received: number, total?: number) => void, onSize: (size: number | null) => void): Promise<Fetched> {
  // Links are signed for a few hours, so a fresh one is asked for each time.
  const option = (await episodeDownloadOptions(job.episode.url)).find((entry) => entry.res === job.res);
  if (!option) throw new Error(`Anime3rb no longer offers ${job.res}p for this episode.`);
  if (cancelled.has(job.file)) throw new Error("Cancelled");
  onSize(option.size);
  return { size: await fetchFile(job, option.link, progress), kind: "mp4" };
}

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

const isAnime3rb = (url: string) => providerIdFromUrl(url) === "anime3rb";

async function keep(job: EpisodeJob, accountId: string) {
  const { file, anime, episode, res } = job;
  const mine = () => account === accountId;
  const progress = (received: number, total?: number) => {
    if (mine()) patchJob(file, { status: "downloading", received, ...(total ? { total } : {}) });
  };
  const { size, kind } = isAnime3rb(episode.url)
    ? await fetchFromAnime3rb(job, progress, (total) => { if (mine()) patchJob(file, { total }); })
    : await fetchFromServers(job, progress);
  // The video matters; a missing cover doesn't fail it.
  const cover = anime.image
    ? await invoke<ArrayBuffer>("image_bytes", { url: anime.image }).then((bytes) => unframe(bytes, "image")).catch(() => undefined)
    : undefined;
  // Cancelled as it finished, or its profile was deleted meanwhile.
  const profiles = keptProfileIds();
  if (cancelled.has(file) || (profiles && !profiles.has(accountId))) {
    await invoke("episode_file_remove", { id: file }).catch(() => undefined);
    throw new Error("Cancelled");
  }
  const addedAt = Date.now();
  const record: Saved = { key: keyOf(episode.url, accountId), accountId, file, anime, episode, res, size, kind, cover, addedAt };
  try {
    await transaction("readwrite", (store) => store.put(record));
  } catch (error) {
    void invoke("episode_file_remove", { id: file }).catch(() => undefined);
    throw error;
  }
  if (mine()) {
    emit({
      jobs: state.jobs.filter((entry) => entry.file !== file),
      saved: [asSaved(record), ...state.saved.filter((entry) => entry.episode.url !== episode.url)],
    });
  }
}

/** One at a time: Anime3rb may open its check, and the files are large. */
async function work() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const job = state.jobs.find((entry) => entry.status === "waiting");
      if (!job || !account) return;
      const accountId = account;
      patchJob(job.file, { status: isAnime3rb(job.episode.url) ? "checking" : "finding", received: 0, total: null, error: undefined });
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

/** Downloads an episode in one of the offered qualities, or tries a failed one again. */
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
  if (!isAnime3rb(job.episode.url)) void invoke("episode_save_cancel", { id: file }).catch(() => undefined);
  else if (window.Anime3rbAndroid?.cancelEpisodeDownload) window.Anime3rbAndroid.cancelEpisodeDownload(file);
  else void invoke("episode_download_cancel", { id: file }).catch(() => undefined);
}

export async function removeEpisode(entry: SavedEpisode) {
  await invoke("episode_file_remove", { id: entry.file });
  await transaction("readwrite", (store) => store.delete(entry.key));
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

export function hasRunningEpisodeDownload(): boolean {
  return state.jobs.some((job) => job.status !== "failed");
}
