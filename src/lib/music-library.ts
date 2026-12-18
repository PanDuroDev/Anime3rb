import { useSyncExternalStore } from "react";
import { ACCOUNT_CHANGE_EVENT, getAccountStorage, getCurrentAccountId } from "./accounts";
import { readAudioTags } from "./audio-tags";
import { downloadedCover } from "./music-downloads";
import { itemId, MUSIC_SOURCES, musicImage, type MusicTrack, type PlayableItem } from "./music-api";
import { DOWNLOADS_MOVED_EVENT, musicFileRecords as transaction } from "./profile-downloads";

/* Liked songs and stations, and recently played, per profile. */

export const LIKED_KEY = "music-liked";
export const RECENT_KEY = "music-recent";
export const RECENT_LIMIT = 30;
const CHANGE_EVENT = "anime3rb:music-library-change";

export type SavedMusic = { item: PlayableItem; savedAt: number };

function isPlayable(value: unknown): value is PlayableItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  if (item.kind === "track") {
    const track = item.track as Record<string, unknown> | undefined;
    // Songs saved from a source the app no longer has (Deezer's previews) drop out.
    return typeof track?.id === "string" && typeof track.title === "string" && typeof track.artist === "string"
      && (MUSIC_SOURCES as readonly unknown[]).includes(track.source);
  }
  if (item.kind === "station") {
    const station = item.station as Record<string, unknown> | undefined;
    return typeof station?.id === "string" && typeof station.name === "string" && typeof station.url === "string"
      && station.url.startsWith("https://");
  }
  return false;
}

/** The songs and stations in `value` that this version can play. */
export const cleanSavedMusic = (value: unknown): Saved[] =>
  Array.isArray(value) ? value.filter((entry) => isPlayable(entry?.item) && typeof entry.savedAt === "number") : [];

/** Both lists in one, each item once, the newest first. */
export function mergeSavedMusic(ours: readonly Saved[], theirs: readonly Saved[]): Saved[] {
  const known = new Set(ours.map(({ item }) => itemId(item)));
  return [...ours, ...theirs.filter(({ item }) => !known.has(itemId(item)))].sort((a, b) => b.savedAt - a.savedAt);
}

export function readSavedMusic(key: typeof LIKED_KEY | typeof RECENT_KEY, accountId?: string): Saved[] {
  try {
    return cleanSavedMusic(JSON.parse(getAccountStorage(accountId).getItem(key) ?? "[]"));
  } catch {
    return [];
  }
}

type Saved = SavedMusic;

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
function snapshot(key: typeof LIKED_KEY | typeof RECENT_KEY): Saved[] {
  const cacheKey = getCurrentAccountId() + ":" + key;
  let value = snapshots.get(cacheKey);
  if (!value) {
    value = readSavedMusic(key);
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
  const liked = readSavedMusic(LIKED_KEY);
  const next = liked.some((entry) => itemId(entry.item) === id)
    ? liked.filter((entry) => itemId(entry.item) !== id)
    : [{ item, savedAt: Date.now() }, ...liked];
  write(LIKED_KEY, next);
  return next.length > liked.length;
}

export function rememberPlayed(item: PlayableItem) {
  if (item.kind === "track" && item.track.source === "local") return;
  const id = itemId(item);
  const recent = readSavedMusic(RECENT_KEY).filter((entry) => itemId(entry.item) !== id);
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

const LOCAL_EVENT = "anime3rb:music-local-change";

type LocalRecord = {
  id: string;
  accountId: string;
  track: MusicTrack;
  file: Blob;
  /** The cover art the file carries, if any. */
  cover?: Blob;
  addedAt: number;
};

/** A song file's cover is named by this prefix and the song's id. */
const LOCAL_ART = "local-art:";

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

export const isAudioFile = (file: File) =>
  file.type.startsWith("audio/") || /\.(mp3|m4a|aac|flac|wav|ogg|opus|webm)$/i.test(file.name);

const fileKey = (file: Blob) => `${file instanceof File ? file.name : ""}:${file.size}`;

/**
 * Keeps song files on this device, with the title, artist, album and cover
 * they carry (the file name stands in when they carry none). A file that is
 * already here is skipped.
 */
export async function addLocalFiles(files: Iterable<File>): Promise<{ added: number; duplicates: number }> {
  const accountId = getCurrentAccountId();
  const existing = await transaction<LocalRecord[]>("readonly", (store) =>
    store.index("accountId").getAll(accountId) as IDBRequest<LocalRecord[]>,
  );
  const known = new Set(existing.map((record) => fileKey(record.file)));
  let added = 0;
  let duplicates = 0;
  let order = Date.now();
  for (const file of files) {
    if (!isAudioFile(file)) continue;
    if (known.has(fileKey(file))) {
      duplicates += 1;
      continue;
    }
    known.add(fileKey(file));
    const tags = readAudioTags(await file.arrayBuffer());
    const names = trackNamesFromFile(file.name);
    const id = "local:" + (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const cover = tags.picture ? new Blob([tags.picture.data], { type: tags.picture.mime }) : undefined;
    const track: MusicTrack = {
      id,
      source: "local",
      title: tags.title ?? names.title,
      artist: tags.artist ?? (tags.title ? "Unknown artist" : names.artist),
      album: tags.album ?? null,
      artwork: cover ? LOCAL_ART + id : null,
      durationSeconds: await audioDuration(file),
      fullLength: true,
      explicit: false,
    };
    // Files added together keep the order they were picked in.
    const record: LocalRecord = { id, accountId, track, file, cover, addedAt: order-- };
    await transaction("readwrite", (store) => store.put(record));
    added += 1;
  }
  if (added) window.dispatchEvent(new Event(LOCAL_EVENT));
  return { added, duplicates };
}

/**
 * An object URL for a song's cover: a local file's own cover from this
 * device, a downloaded song's from its download, anything else through Rust (the hosts vary and the CSP is strict).
 */
export async function musicArtUrl(src: string): Promise<string> {
  if (!src.startsWith(LOCAL_ART)) {
    const kept = await downloadedCover(src);
    return kept ? URL.createObjectURL(kept) : musicImage(src);
  }
  const record = await transaction<LocalRecord | undefined>("readonly", (store) =>
    store.get(src.slice(LOCAL_ART.length)) as IDBRequest<LocalRecord | undefined>,
  );
  if (!record?.cover) throw new Error("This song has no cover.");
  return URL.createObjectURL(record.cover);
}

export async function listLocalTracks(): Promise<MusicTrack[]> {
  const accountId = getCurrentAccountId();
  const records = await transaction<LocalRecord[]>("readonly", (store) =>
    store.index("accountId").getAll(accountId) as IDBRequest<LocalRecord[]>,
  );
  return records.sort((a, b) => b.addedAt - a.addedAt).map((record) => record.track);
}

export async function removeLocalTrack(id: string) {
  const accountId = getCurrentAccountId();
  const record = await transaction<LocalRecord | undefined>("readonly", (store) =>
    store.get(id) as IDBRequest<LocalRecord | undefined>,
  );
  if (!record || record.accountId !== accountId || record.track.source !== "local") return;
  if (!window.confirm(`Delete "${record.track.title}" from this device?`)) return;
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
  window.addEventListener(DOWNLOADS_MOVED_EVENT, listener);
  window.addEventListener(ACCOUNT_CHANGE_EVENT, listener);
  return () => {
    window.removeEventListener(LOCAL_EVENT, listener);
    window.removeEventListener(DOWNLOADS_MOVED_EVENT, listener);
    window.removeEventListener(ACCOUNT_CHANGE_EVENT, listener);
  };
}
