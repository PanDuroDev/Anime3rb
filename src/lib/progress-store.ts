import { reportStorageWriteFailure } from "./storage-warning.js";
import {
  normalizePlaybackIdentity,
  playbackIdentityKey,
  type ProgressIdentityFields,
} from "./media-identity.js";
import { currentProviderUrl } from "./provider-definitions.ts";

export const PROGRESS_STORAGE_VERSION = 2;

/**
 * Watch history kept per profile. Every save rewrites the whole history, so
 * without a limit it grew for months until device storage filled up and
 * saving stopped. The oldest entries beyond this are dropped.
 */
export const MAX_PROGRESS_RECORDS = 2000;

export type StoredProgress = ProgressIdentityFields & {
  url: string;
  name: string;
  anime: string;
  image: string;
  time: number;
  duration: number;
  at: number;
  manualWatched?: boolean;
};

export interface ProgressStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ProgressStore {
  read(): StoredProgress[];
  refresh(): StoredProgress[];
  save(entry: StoredProgress): StoredProgress;
  /** Removes episodes by address, or one playback item by identity. Addresses go in one write. */
  remove(target: readonly string[] | ProgressIdentityFields): boolean;
  find(url: string, identity?: ProgressIdentityFields): StoredProgress | undefined;
}

export function normalizeStoredProgress(value: unknown): StoredProgress | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  const valid =
    typeof item.url === "string" && item.url.trim().length > 0 &&
    typeof item.name === "string" &&
    typeof item.anime === "string" &&
    typeof item.image === "string" &&
    typeof item.time === "number" && Number.isFinite(item.time) && item.time >= 0 &&
    typeof item.duration === "number" && Number.isFinite(item.duration) && item.duration >= 0 &&
    typeof item.at === "number" && Number.isFinite(item.at) && item.at >= 0 &&
    (item.manualWatched === undefined || typeof item.manualWatched === "boolean");
  if (!valid) return null;

  const url = currentProviderUrl(item.url as string);
  const identity = normalizePlaybackIdentity({
    providerId: typeof item.providerId === "string" ? item.providerId : undefined,
    mediaId: typeof item.mediaId === "string" ? item.mediaId : undefined,
    canonicalWorkId: typeof item.canonicalWorkId === "string" ? item.canonicalWorkId : undefined,
    // An item without an id of its own is named by its address.
    playbackItemId: typeof item.playbackItemId !== "string" ? undefined
      : item.playbackItemId === "item:" + item.url ? "item:" + url : item.playbackItemId,
    canonicalPlaybackItemId: typeof item.canonicalPlaybackItemId === "string"
      ? item.canonicalPlaybackItemId
      : undefined,
  }, url);
  const mediaUrl = typeof item.mediaUrl === "string" && item.mediaUrl.trim()
    ? currentProviderUrl(item.mediaUrl)
    : undefined;

  return {
    url,
    name: item.name as string,
    anime: item.anime as string,
    image: currentProviderUrl(item.image as string),
    time: item.time as number,
    duration: item.duration as number,
    at: item.at as number,
    ...identity,
    ...(mediaUrl ? { mediaUrl } : {}),
    ...(typeof item.manualWatched === "boolean" ? { manualWatched: item.manualWatched } : {}),
  };
}

/** A short name for a text, the same every time. */
function textHash(text: string): string {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Copy unreadable stored text to a side key; false if it could not be kept.
 * The key comes from the text, so each start finds the copy it already made
 * instead of adding another until the storage is full.
 */
export function preserveCorruptCopy(storage: ProgressStorage, key: string, serialized: string): boolean {
  const copyKey = key + ":corrupt:" + textHash(serialized);
  try {
    if (storage.getItem(copyKey) === serialized) return true;
    storage.setItem(copyKey, serialized);
    return storage.getItem(copyKey) === serialized;
  } catch {
    return false;
  }
}

/**
 * Reads a store's JSON. Without a `value` there is nothing to use, and
 * `readOnly` says whether saving now could destroy the user's only copy.
 */
export function readStoredJson(storage: ProgressStorage, key: string): { value: unknown } | { readOnly: boolean } {
  let serialized: string | null;
  try {
    serialized = storage.getItem(key);
  } catch {
    // Unreadable is not empty: saving now would overwrite the user's data.
    return { readOnly: true };
  }
  if (serialized === null) return { readOnly: false };
  try {
    return { value: JSON.parse(serialized) as unknown };
  } catch {
    // Keep the damaged text beside the store before starting over.
    return { readOnly: !preserveCorruptCopy(storage, key, serialized) };
  }
}

/** Saves a store. When it can't, the session goes on with what is in memory,
 *  and a full device raises the notice instead of failing silently. */
export function writeStoredJson(storage: ProgressStorage, key: string, value: unknown): void {
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch (error) {
    reportStorageWriteFailure(error);
  }
}

function cloneProgress(entry: StoredProgress): StoredProgress {
  return { ...entry };
}

/**
 * Upsert by provider + work + playback item. A globally canonical playback id
 * is required before two different providers' progress rows can be merged.
 */
export function upsertProgress<T extends StoredProgress>(entries: readonly T[], entry: T): T[] {
  const key = playbackIdentityKey(entry, entry.url);
  const existing = entries.find((candidate) =>
    playbackIdentityKey(candidate, candidate.url) === key
  );
  const updated = existing ? { ...existing, ...entry } : entry;
  return [updated, ...entries.filter((candidate) =>
    playbackIdentityKey(candidate, candidate.url) !== key
  )];
}

const isAddressList = (target: readonly string[] | ProgressIdentityFields): target is readonly string[] =>
  Array.isArray(target);

export function createProgressStore(
  storage: ProgressStorage,
  options: { key?: string } = {},
): ProgressStore {
  const key = options.key ?? "a3:progress";
  let loaded = false;
  let readOnly = false;
  let records: StoredProgress[] = [];

  const persist = (next: StoredProgress[]) => {
    if (readOnly) throw new Error("Progress data could not be read safely (it was damaged or written by a newer app version) and is read-only.");
    const kept = next.length > MAX_PROGRESS_RECORDS
      ? [...next].sort((left, right) => right.at - left.at).slice(0, MAX_PROGRESS_RECORDS)
      : next;
    records = kept.map(cloneProgress);
    writeStoredJson(storage, key, { version: PROGRESS_STORAGE_VERSION, records });
  };

  const read = (): StoredProgress[] => {
    if (loaded) return records;
    loaded = true;
    const stored = readStoredJson(storage, key);
    if (!("value" in stored)) {
      readOnly = stored.readOnly;
      records = [];
      return records;
    }
    const parsed = stored.value;

    let rows: unknown[] = [];
    let needsMigration = false;
    if (Array.isArray(parsed)) {
      rows = parsed;
      needsMigration = true;
    } else if (typeof parsed === "object" && parsed !== null) {
      const envelope = parsed as Record<string, unknown>;
      // Only the current envelope is understood. Anything else stays byte-for-byte
      // intact so a newer or malformed writer never gets replaced by empty data.
      if (
        envelope.version !== PROGRESS_STORAGE_VERSION ||
        !Array.isArray(envelope.records)
      ) {
        readOnly = true;
        records = [];
        return records;
      }
      rows = envelope.records;
    }

    const normalized = rows
      .map(normalizeStoredProgress)
      .filter((entry): entry is StoredProgress => entry !== null);
    records = [];
    // Index by identity: a findIndex per row made loading quadratic.
    const indexByIdentity = new Map<string, number>();
    for (const entry of normalized) {
      const identity = playbackIdentityKey(entry, entry.url);
      const index = indexByIdentity.get(identity) ?? -1;
      if (index < 0) {
        indexByIdentity.set(identity, records.length);
        records.push(entry);
      }
      else {
        const current = records[index];
        const latest = entry.at >= current.at ? entry : current;
        records[index] = {
          ...latest,
          time: Math.max(current.time, entry.time),
          at: Math.max(current.at, entry.at),
        };
      }
    }
    if (needsMigration) persist(records);
    return records;
  };

  return {
    read() {
      return read().map(cloneProgress);
    },

    refresh() {
      loaded = false;
      readOnly = false;
      records = [];
      return read().map(cloneProgress);
    },

    save(entry) {
      const normalized = normalizeStoredProgress(entry);
      if (!normalized) throw new TypeError("Invalid progress record.");
      const current = read();
      const next = upsertProgress(current, normalized);
      persist(next);
      return cloneProgress(next[0]);
    },

    remove(target) {
      const current = read();
      let next: StoredProgress[];
      if (isAddressList(target)) {
        const urls = new Set(target.map(currentProviderUrl));
        next = current.filter((entry) => !urls.has(entry.url));
      } else {
        const removed = playbackIdentityKey(target, target.mediaUrl ?? "");
        next = current.filter((entry) => playbackIdentityKey(entry, entry.url) !== removed);
      }
      if (next.length === current.length) return false;
      persist(next);
      return true;
    },

    find(address, identity) {
      const url = currentProviderUrl(address);
      const current = read();
      if (identity) {
        const key = playbackIdentityKey(identity, url);
        // Every writer pairs an episode URL with that episode's own identity.
        // A row whose URL differs was written by the old episode-switch bug
        // (the outgoing episode's time under the next episode's identity), so
        // it is not this episode's position.
        const matched = current.find((entry) =>
          playbackIdentityKey(entry, entry.url) === key && entry.url === url
        );
        if (matched) return matched;

        // V1 rows only had the playback URL. Re-key an exact URL match on first
        // use so old resume points survive the provider-item ID migration.
        const legacy = current.find((entry) => entry.url === url);
        if (!legacy) return undefined;
        const upgraded = normalizeStoredProgress({ ...legacy, ...identity, url });
        if (!upgraded) return legacy;
        persist([upgraded, ...current.filter((entry) => entry !== legacy)]);
        return cloneProgress(upgraded);
      }
      return current.find((entry) => entry.url === url);
    },
  };
}
