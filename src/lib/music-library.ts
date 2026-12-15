import { useSyncExternalStore } from "react";
import { ACCOUNT_CHANGE_EVENT, getAccountStorage, getCurrentAccountId } from "./accounts";
import { itemId, type MusicTrack, type PlayableItem } from "./music-api";

/* Liked songs and stations, and recently played, per profile. */

const LIKED_KEY = "music-liked";
const RECENT_KEY = "music-recent";
const RECENT_LIMIT = 30;
const CHANGE_EVENT = "anime3rb:music-library-change";

type Saved = { item: PlayableItem; savedAt: number };

function isPlayable(value: unknown): value is PlayableItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  if (item.kind === "track") {
    const track = item.track as Record<string, unknown> | undefined;
    return typeof track?.id === "string" && typeof track.title === "string" && typeof track.artist === "string";
  }
  if (item.kind === "station") {
    const station = item.station as Record<string, unknown> | undefined;
    return typeof station?.id === "string" && typeof station.name === "string" && typeof station.url === "string"
      && station.url.startsWith("https://");
  }
  return false;
}

function read(key: string): Saved[] {
  try {
    const parsed = JSON.parse(getAccountStorage().getItem(key) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry) => isPlayable(entry?.item) && typeof entry.savedAt === "number");
  } catch {
    return [];
  }
}

function write(key: string, entries: Saved[]) {
  try {
    getAccountStorage().setItem(key, JSON.stringify(entries));
  } catch {
    // Storage full: the library keeps working for this session.
  }
  snapshots.clear();
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

const snapshots = new Map<string, Saved[]>();
function snapshot(key: string): Saved[] {
  const cacheKey = getCurrentAccountId() + ":" + key;
  let value = snapshots.get(cacheKey);
  if (!value) {
    value = read(key);
    snapshots.set(cacheKey, value);
  }
  return value;
}

function subscribe(listener: () => void) {
  const refresh = () => {
    snapshots.clear();
    listener();
  };
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener(ACCOUNT_CHANGE_EVENT, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener(ACCOUNT_CHANGE_EVENT, refresh);
    window.removeEventListener("storage", refresh);
  };
}

export const readLikedItems = () => snapshot(LIKED_KEY);
export const readRecentItems = () => snapshot(RECENT_KEY);

export function isLiked(id: string): boolean {
  return snapshot(LIKED_KEY).some((entry) => itemId(entry.item) === id);
}

export function toggleLiked(item: PlayableItem): boolean {
  // A local file only exists on this device; liking keeps it in "On this device" instead.
  if (item.kind === "track" && item.track.source === "local") return false;
  const id = itemId(item);
  const liked = read(LIKED_KEY);
  const next = liked.some((entry) => itemId(entry.item) === id)
    ? liked.filter((entry) => itemId(entry.item) !== id)
    : [{ item, savedAt: Date.now() }, ...liked];
  write(LIKED_KEY, next);
  return next.length > liked.length;
}

export function rememberPlayed(item: PlayableItem) {
  if (item.kind === "track" && item.track.source === "local") return;
  const id = itemId(item);
  const recent = read(RECENT_KEY).filter((entry) => itemId(entry.item) !== id);
  write(RECENT_KEY, [{ item, savedAt: Date.now() }, ...recent].slice(0, RECENT_LIMIT));
}

export function useLikedItems(): Saved[] {
  return useSyncExternalStore(subscribe, readLikedItems, readLikedItems);
}

export function useRecentItems(): Saved[] {
  return useSyncExternalStore(subscribe, readRecentItems, readRecentItems);
}

export function useIsLiked(id: string | null): boolean {
  const liked = useLikedItems();
  return id ? liked.some((entry) => itemId(entry.item) === id) : false;
}

/* Songs from the user's own files, kept in IndexedDB on this device. */

const DB_NAME = "anime3rb-music";
const STORE = "files";
const LOCAL_EVENT = "anime3rb:music-local-change";

type LocalRecord = { id: string; accountId: string; track: MusicTrack; file: Blob; addedAt: number };

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This device can't keep music files."));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: "id" });
      store.createIndex("accountId", "accountId");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Music files are unavailable."));
  });
}

async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Music files are unavailable."));
    });
  } finally {
    db.close();
  }
}

/** "Artist - Title.mp3" → artist and title; otherwise the file name is the title. */
export function trackNamesFromFile(name: string): { title: string; artist: string } {
  const base = name.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
  const match = base.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (match) return { artist: match[1].trim(), title: match[2].trim() };
  return { title: base || name, artist: "Unknown artist" };
}

function audioDuration(file: Blob): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    const done = (value: number | null) => {
      URL.revokeObjectURL(url);
      resolve(value);
    };
    audio.preload = "metadata";
    audio.onloadedmetadata = () => done(Number.isFinite(audio.duration) ? audio.duration : null);
    audio.onerror = () => done(null);
    window.setTimeout(() => done(null), 4000);
    audio.src = url;
  });
}

export async function addLocalFiles(files: Iterable<File>): Promise<number> {
  const accountId = getCurrentAccountId();
  let added = 0;
  for (const file of files) {
    if (!file.type.startsWith("audio/") && !/\.(mp3|m4a|aac|flac|wav|ogg|opus|webm)$/i.test(file.name)) continue;
    const names = trackNamesFromFile(file.name);
    const id = "local:" + (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const track: MusicTrack = {
      id,
      source: "local",
      title: names.title,
      artist: names.artist,
      album: null,
      artwork: null,
      durationSeconds: await audioDuration(file),
      fullLength: true,
      explicit: false,
    };
    await transaction("readwrite", (store) => store.put({ id, accountId, track, file, addedAt: Date.now() } satisfies LocalRecord));
    added += 1;
  }
  if (added) window.dispatchEvent(new Event(LOCAL_EVENT));
  return added;
}

export async function listLocalTracks(): Promise<MusicTrack[]> {
  const accountId = getCurrentAccountId();
  const records = await transaction<LocalRecord[]>("readonly", (store) =>
    store.index("accountId").getAll(accountId) as IDBRequest<LocalRecord[]>,
  );
  return records.sort((a, b) => b.addedAt - a.addedAt).map((record) => record.track);
}

export async function removeLocalTrack(id: string) {
  await transaction("readwrite", (store) => store.delete(id));
  window.dispatchEvent(new Event(LOCAL_EVENT));
}

export async function localTrackFile(id: string): Promise<Blob> {
  const record = await transaction<LocalRecord | undefined>("readonly", (store) => store.get(id) as IDBRequest<LocalRecord | undefined>);
  if (!record || record.accountId !== getCurrentAccountId()) throw new Error("This file is no longer on this device.");
  return record.file;
}

export function subscribeLocalTracks(listener: () => void) {
  window.addEventListener(LOCAL_EVENT, listener);
  window.addEventListener(ACCOUNT_CHANGE_EVENT, listener);
  return () => {
    window.removeEventListener(LOCAL_EVENT, listener);
    window.removeEventListener(ACCOUNT_CHANGE_EVENT, listener);
  };
}
