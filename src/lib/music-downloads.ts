import { useEffect, useSyncExternalStore } from "react";
import { ACCOUNT_CHANGE_EVENT, getCurrentAccountId } from "./accounts";
import { musicDownload, musicImageBlob, musicLyrics, type MusicLyrics, type MusicTrack } from "./music-api";

/* Songs kept on this device to play offline, with their cover and lyrics.
   Only songs their source offers as a download can be kept. Per profile. */

const DB_NAME = "anime3rb-downloads";
const STORE = "songs";

type Saved = {
  key: string;
  accountId: string;
  track: MusicTrack;
  file: Blob;
  cover?: Blob;
  lyrics?: MusicLyrics | null;
  addedAt: number;
};

export type SavedSong = { track: MusicTrack; size: number; addedAt: number };
export type DownloadJob = {
  track: MusicTrack;
  status: "waiting" | "downloading" | "failed";
  received: number;
  total: number | null;
  error?: string;
};
export type Downloads = { saved: SavedSong[]; jobs: DownloadJob[]; ready: boolean; error: string | null };

const EMPTY: Downloads = { saved: [], jobs: [], ready: false, error: null };
let state: Downloads = EMPTY;
let account: string | null = null;
let loading: Promise<void> | null = null;
let running = false;
const listeners = new Set<() => void>();

function emit(patch: Partial<Downloads>) {
  state = { ...state, ...patch };
  for (const listener of [...listeners]) listener();
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This device can't keep downloads."));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: "key" }).createIndex("accountId", "accountId");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Downloads are unavailable."));
  });
}

/** Resolves once the change is really on disk, not only asked for. */
async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const change = db.transaction(STORE, mode);
      const request = run(change.objectStore(STORE));
      const failed = () => {
        const error = change.error ?? request.error;
        reject(error?.name === "QuotaExceededError"
          ? new Error("There isn't enough space on this device.")
          : error ?? new Error("Downloads are unavailable."));
      };
      change.oncomplete = () => resolve(request.result);
      change.onerror = failed;
      change.onabort = failed;
    });
  } finally {
    db.close();
  }
}

const keyOf = (id: string, accountId = getCurrentAccountId()) => `${accountId}|${id}`;

/** Reads this profile's downloads once; again after a profile change. */
function ready(): Promise<void> {
  const current = getCurrentAccountId();
  if (loading && account === current) return loading;
  account = current;
  state = EMPTY;
  loading = transaction<Saved[]>("readonly", (store) => store.index("accountId").getAll(current) as IDBRequest<Saved[]>).then(
    (records) => {
      if (account !== current) return;
      const saved = records
        .sort((a, b) => b.addedAt - a.addedAt)
        .map(({ track, file, addedAt }) => ({ track, size: file.size, addedAt }));
      emit({ saved, ready: true });
    },
    (error) => {
      if (account === current) emit({ ready: true, error: error instanceof Error ? error.message : String(error) });
    },
  );
  return loading;
}

const record = (id: string) =>
  transaction<Saved | undefined>("readonly", (store) => store.get(keyOf(id)) as IDBRequest<Saved | undefined>);

async function savedRecord(matches: (song: SavedSong) => boolean): Promise<Saved | undefined> {
  await ready();
  const song = state.saved.find(matches);
  return song && record(song.track.id).catch(() => undefined);
}

/** AnimeThemes offers every file; on Audius each artist decides. Rust checks again before downloading. */
export const canDownload = (track: MusicTrack) =>
  track.source === "animethemes" || (track.source === "audius" && track.downloadable === true);

export const downloadedFile = async (id: string): Promise<Blob | null> =>
  (await savedRecord((song) => song.track.id === id))?.file ?? null;

/** A kept song's cover, by the address it came from. */
export const downloadedCover = async (src: string): Promise<Blob | null> =>
  (await savedRecord((song) => song.track.artwork === src))?.cover ?? null;

/** The lyrics kept with the song, else from the network. */
export async function songLyrics(track: MusicTrack): Promise<MusicLyrics | null> {
  return (await savedRecord((song) => song.track.id === track.id))?.lyrics ?? musicLyrics(track);
}

const patchJob = (id: string, patch: Partial<DownloadJob>) =>
  emit({ jobs: state.jobs.map((job) => (job.track.id === id ? { ...job, ...patch } : job)) });

async function keep(track: MusicTrack, accountId: string) {
  const mine = () => account === accountId;
  const { file } = await musicDownload(track, ({ received, total }) => {
    if (mine()) patchJob(track.id, { received, total });
  });
  // The song matters; a missing cover or lyrics don't fail it.
  const [cover, lyrics] = await Promise.all([
    track.artwork ? musicImageBlob(track.artwork).catch(() => undefined) : undefined,
    musicLyrics(track).catch(() => undefined),
  ]);
  const addedAt = Date.now();
  await transaction("readwrite", (store) => store.put({ key: keyOf(track.id, accountId), accountId, track, file, cover, lyrics, addedAt } satisfies Saved));
  if (mine()) {
    emit({
      jobs: state.jobs.filter((job) => job.track.id !== track.id),
      saved: [{ track, size: file.size, addedAt }, ...state.saved.filter((song) => song.track.id !== track.id)],
    });
  }
}

/** One at a time, so the sources aren't asked for everything at once. */
async function work() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const job = state.jobs.find((entry) => entry.status === "waiting");
      if (!job || !account) return;
      const accountId = account;
      patchJob(job.track.id, { status: "downloading", received: 0, total: null, error: undefined });
      try {
        await keep(job.track, accountId);
      } catch (error) {
        if (account === accountId) {
          patchJob(job.track.id, { status: "failed", error: error instanceof Error ? error.message : String(error) });
        }
      }
    }
  } finally {
    running = false;
  }
}

/** Downloads the song, or tries a failed one again. */
export async function downloadSong(track: MusicTrack) {
  if (!canDownload(track)) return;
  await ready();
  if (state.saved.some((song) => song.track.id === track.id)) return;
  const known = state.jobs.find((job) => job.track.id === track.id);
  if (known && known.status !== "failed") return;
  const job: DownloadJob = { track, status: "waiting", received: 0, total: null };
  emit({ jobs: [...state.jobs.filter((entry) => entry !== known), job] });
  // Asks the system not to clear the downloads when space runs low.
  void globalThis.navigator?.storage?.persist?.().catch(() => undefined);
  await work();
}

/** Takes a waiting or failed song off the list. */
export function dismissDownload(id: string) {
  emit({ jobs: state.jobs.filter((job) => job.track.id !== id || job.status === "downloading") });
}

export async function removeDownload(id: string) {
  await transaction("readwrite", (store) => store.delete(keyOf(id)));
  emit({ saved: state.saved.filter((song) => song.track.id !== id) });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

if (typeof window !== "undefined") {
  window.addEventListener(ACCOUNT_CHANGE_EVENT, () => {
    if (loading && account !== getCurrentAccountId()) void ready();
  });
}

export function useDownloads(): Downloads {
  useEffect(() => {
    void ready();
  }, []);
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export type DownloadState = "none" | "saved" | DownloadJob["status"];

export function useDownload(id: string): { state: DownloadState; progress: number } {
  const downloads = useDownloads();
  return downloadOf(downloads, id);
}

export function downloadOf({ saved, jobs }: Downloads, id: string): { state: DownloadState; progress: number } {
  if (saved.some((song) => song.track.id === id)) return { state: "saved", progress: 1 };
  const job = jobs.find((entry) => entry.track.id === id);
  if (!job) return { state: "none", progress: 0 };
  return { state: job.status, progress: job.total ? Math.min(1, job.received / job.total) : 0 };
}
