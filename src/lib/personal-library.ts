import { preserveCorruptCopy } from "./progress-store";
import { reportStorageWriteFailure } from "./storage-warning";
import { readBackupConsistentValue } from "./backup-transaction.ts";
import { ACCOUNT_CHANGE_EVENT, getAccountStorage, getCurrentAccountId } from "./accounts";
import {
  mediaIdentityKey,
  normalizeMediaIdentity,
  normalizeProviderId,
  sameMediaIdentity,
  type MediaIdentity,
  type MediaSourceReference,
} from "./media-identity";
import { currentProviderUrl } from "./provider-definitions.ts";

export const PERSONAL_LIBRARY_STORAGE_KEY = "a3:personal-library";
export const PERSONAL_LIBRARY_VERSION = 2;

export type PersonalLibraryList = "favorites" | "watchlist";

export interface PersonalLibraryRecord extends Required<Pick<MediaIdentity, "providerId" | "mediaId">> {
  /** Primary provider URL retained for legacy navigation and backup compatibility. */
  url: string;
  /** Stable work identity is independent of provider availability. */
  canonicalWorkId?: string;
  /** Keep every known provider URL so removing a provider never deletes the work. */
  sources: MediaSourceReference[];
  name: string;
  image: string;
  lists: PersonalLibraryList[];
  addedAt: number;
  updatedAt: number;
}

export interface PersonalLibraryRecordInput extends MediaIdentity {
  url: string;
  name: string;
  image?: string;
  lists: readonly PersonalLibraryList[];
}

export type PersonalLibraryTarget = string | (MediaIdentity & { url?: string });

export type PersonalLibraryRecordUpdate = Partial<
  Pick<PersonalLibraryRecord, "name" | "image" | "lists">
>;

export interface PersonalLibraryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface PersonalLibraryStore {
  read(): PersonalLibraryRecord[];
  refresh(): PersonalLibraryRecord[];
  add(input: PersonalLibraryRecordInput): PersonalLibraryRecord;
  update(target: string, changes: PersonalLibraryRecordUpdate): PersonalLibraryRecord | null;
  remove(target: PersonalLibraryTarget): boolean;
}

interface StoredLibraryV2 {
  version: 2;
  records: PersonalLibraryRecord[];
}

interface LegacyLibraryV0 {
  version: 0;
  items?: unknown[];
  records?: unknown[];
}

const isLibraryList = (value: unknown): value is PersonalLibraryList =>
  value === "favorites" || value === "watchlist";

const isTimestamp = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

function canonicalUrlOrOriginal(value: string): string {
  const canonical = canonicalAnimeLibraryUrl(value);
  return canonical ?? currentProviderUrl(value.trim());
}

/** Preserve the old canonical Anime3rb URL behavior for compatibility callers. */
export function canonicalAnimeLibraryUrl(value: string): string | null {
  try {
    const parsed = new URL(value);
    const match = parsed.pathname.match(/^\/titles\/([a-z0-9-]+)\/?$/i);
    if (
      parsed.protocol !== "https:" ||
      !["anime3rb.com", "www.anime3rb.com"].includes(parsed.hostname) ||
      parsed.username ||
      parsed.password ||
      parsed.port ||
      !match
    ) return null;
    return "https://anime3rb.com/titles/" + match[1].toLowerCase();
  } catch {
    return null;
  }
}

function normalizeLists(value: unknown): PersonalLibraryList[] {
  if (!Array.isArray(value)) return [];
  const lists: PersonalLibraryList[] = [];
  for (const item of value) {
    if (isLibraryList(item) && !lists.includes(item)) lists.push(item);
  }
  return lists;
}

function normalizeSourceReference(value: unknown): MediaSourceReference | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  const providerId = normalizeProviderId(item.providerId);
  const mediaId = typeof item.mediaId === "string" ? item.mediaId.trim() : "";
  const url = typeof item.url === "string" ? currentProviderUrl(item.url.trim()) : "";
  if (!providerId || !mediaId || !url) return null;
  const canonicalWorkId = typeof item.canonicalWorkId === "string" && item.canonicalWorkId.trim()
    ? item.canonicalWorkId.trim()
    : undefined;
  return {
    providerId,
    mediaId,
    url,
    ...(canonicalWorkId ? { canonicalWorkId } : {}),
  };
}

function sourceReferenceKey(source: MediaSourceReference): string {
  return JSON.stringify([source.providerId, source.mediaId]);
}

function mergeSources(
  current: readonly MediaSourceReference[],
  incoming: readonly MediaSourceReference[],
): MediaSourceReference[] {
  const sources = new Map<string, MediaSourceReference>();
  for (const source of [...current, ...incoming]) {
    const key = sourceReferenceKey(source);
    const previous = sources.get(key);
    sources.set(key, previous
      ? { ...previous, ...source, url: source.url || previous.url }
      : { ...source });
  }
  return [...sources.values()];
}

function cloneRecord(record: PersonalLibraryRecord): PersonalLibraryRecord {
  return {
    ...record,
    lists: [...record.lists],
    sources: record.sources.map((source) => ({ ...source })),
  };
}

export function personalLibraryIdentityKey(record: MediaIdentity & { url: string }): string {
  return mediaIdentityKey(record, record.url);
}

export function findPersonalLibraryRecord(
  entries: readonly PersonalLibraryRecord[],
  target: PersonalLibraryTarget,
): PersonalLibraryRecord | undefined {
  if (typeof target === "string") {
    const canonical = canonicalUrlOrOriginal(target);
    return entries.find((entry) =>
      entry.url === target ||
      entry.url === canonical ||
      entry.sources.some((source) => source.url === target || source.url === canonical)
    );
  }

  const targetUrl = typeof target.url === "string" ? currentProviderUrl(target.url) : "";
  const identity = normalizeMediaIdentity(target, targetUrl);
  return entries.find((entry) => {
    if (targetUrl && (
      entry.url === targetUrl ||
      entry.sources.some((source) => source.url === targetUrl)
    )) return true;
    return sameMediaIdentity(entry, identity);
  });
}

export function normalizePersonalLibraryRecord(
  value: unknown,
  fallbackTimestamp = Date.now(),
): PersonalLibraryRecord | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  const rawUrl = typeof item.url === "string" ? item.url.trim() : "";
  const name = typeof item.name === "string" ? item.name.trim() : "";
  const lists = normalizeLists(item.lists);
  if (!rawUrl || !name || lists.length === 0) return null;

  const url = canonicalUrlOrOriginal(rawUrl);
  const identity = normalizeMediaIdentity({
    providerId: typeof item.providerId === "string" ? item.providerId : undefined,
    mediaId: typeof item.mediaId === "string" ? item.mediaId : undefined,
    canonicalWorkId: typeof item.canonicalWorkId === "string" ? item.canonicalWorkId : undefined,
  }, url);
  const sourceRows = Array.isArray(item.sources)
    ? item.sources.map(normalizeSourceReference).filter(
        (source): source is MediaSourceReference => source !== null,
      )
    : [];
  const fallbackSource: MediaSourceReference = {
    providerId: identity.providerId,
    mediaId: identity.mediaId,
    url,
    ...(identity.canonicalWorkId ? { canonicalWorkId: identity.canonicalWorkId } : {}),
  };
  const sources = mergeSources([fallbackSource], sourceRows);
  const addedAt = isTimestamp(item.addedAt) ? item.addedAt : fallbackTimestamp;
  const updatedAt = isTimestamp(item.updatedAt) ? item.updatedAt : addedAt;

  return {
    ...identity,
    url,
    ...(identity.canonicalWorkId ? { canonicalWorkId: identity.canonicalWorkId } : {}),
    sources,
    name,
    image: typeof item.image === "string" ? currentProviderUrl(item.image) : "",
    lists,
    addedAt,
    updatedAt,
  };
}

export function mergePersonalLibraryRecords(
  current: PersonalLibraryRecord,
  incoming: PersonalLibraryRecord,
): PersonalLibraryRecord {
  const latest = incoming.updatedAt >= current.updatedAt ? incoming : current;
  const canonicalWorkId = current.canonicalWorkId ?? incoming.canonicalWorkId;
  const identity = {
    providerId: latest.providerId,
    mediaId: latest.mediaId,
    ...(canonicalWorkId ? { canonicalWorkId } : {}),
  };
  return {
    ...latest,
    ...identity,
    url: latest.url || current.url,
    image: latest.image || current.image,
    sources: mergeSources(current.sources, incoming.sources),
    lists: [...current.lists, ...incoming.lists.filter((list) => !current.lists.includes(list))],
    addedAt: Math.min(current.addedAt, incoming.addedAt),
    updatedAt: Math.max(current.updatedAt, incoming.updatedAt),
  };
}

function normalizeStoredRecords(values: unknown[], fallbackTimestamp: number): PersonalLibraryRecord[] {
  const records: PersonalLibraryRecord[] = [];
  for (const value of values) {
    const record = normalizePersonalLibraryRecord(value, fallbackTimestamp);
    if (!record) continue;
    const existingIndex = records.findIndex((current) => sameMediaIdentity(current, record));
    if (existingIndex < 0) records.push(record);
    else records[existingIndex] = mergePersonalLibraryRecords(records[existingIndex], record);
  }
  return records.sort((left, right) => right.updatedAt - left.updatedAt);
}

function migrateLegacyRecord(value: unknown, now: number): PersonalLibraryRecord | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  const lists = normalizeLists(item.lists);
  if (item.favorite === true && !lists.includes("favorites")) lists.push("favorites");
  if (item.watchlist === true && !lists.includes("watchlist")) lists.push("watchlist");
  const addedAt = isTimestamp(item.addedAt)
    ? item.addedAt
    : isTimestamp(item.createdAt) ? item.createdAt : now;
  const updatedAt = isTimestamp(item.updatedAt) ? item.updatedAt : addedAt;
  return normalizePersonalLibraryRecord({
    ...item,
    url: item.url ?? item.animeUrl,
    name: item.name ?? item.title,
    image: item.image ?? item.posterUrl ?? "",
    lists,
    addedAt,
    updatedAt,
  }, now);
}

function cloneRecords(records: readonly PersonalLibraryRecord[]): PersonalLibraryRecord[] {
  return records.map(cloneRecord);
}

export function createPersonalLibraryStore(
  storage: PersonalLibraryStorage,
  options: { key?: string; now?: () => number } = {},
): PersonalLibraryStore {
  const key = options.key ?? PERSONAL_LIBRARY_STORAGE_KEY;
  const now = options.now ?? Date.now;
  let loaded = false;
  let readOnly = false;
  let records: PersonalLibraryRecord[] = [];

  const persist = (nextRecords: PersonalLibraryRecord[]) => {
    if (readOnly) {
      throw new Error("Personal library data could not be read safely (it was damaged or written by a newer app version) and is read-only.");
    }
    records = cloneRecords(nextRecords);
    const payload: StoredLibraryV2 = { version: PERSONAL_LIBRARY_VERSION, records: cloneRecords(records) };
    try {
      storage.setItem(key, JSON.stringify(payload));
    } catch (error) {
      // Keep this session's updates in memory, and tell the user when the
      // device is full instead of failing silently.
      reportStorageWriteFailure(error);
    }
  };

  const load = (): PersonalLibraryRecord[] => {
    if (loaded) return records;
    loaded = true;
    let serialized: string | null;
    try {
      serialized = storage.getItem(key);
    } catch {
      // Unreadable is not empty: saving now would overwrite the user's data.
      readOnly = true;
      records = [];
      return records;
    }
    if (serialized === null) {
      records = [];
      return records;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(serialized);
    } catch {
      // Keep the damaged text beside the store before starting over, so a
      // fresh save never destroys the only copy of the user's library.
      readOnly = !preserveCorruptCopy(storage, key, serialized);
      records = [];
      return records;
    }

    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const stored = parsed as Record<string, unknown>;
      const version = stored.version;
      // Any envelope we cannot prove we understand stays byte-for-byte intact:
      // writing an empty v2 store over it would destroy the user's data.
      if (
        typeof version !== "number" ||
        ![0, 1, PERSONAL_LIBRARY_VERSION].includes(version) ||
        (version === PERSONAL_LIBRARY_VERSION && !Array.isArray(stored.records))
      ) {
        readOnly = true;
        records = [];
        return records;
      }

      if (version === PERSONAL_LIBRARY_VERSION) {
        records = normalizeStoredRecords(stored.records as unknown[], now());
        return records;
      }

      if (version === 1) {
        let legacyRecords: unknown[] = [];
        if (Array.isArray(stored.records)) legacyRecords = stored.records;
        else if (Array.isArray(stored.entries)) {
          legacyRecords = stored.entries.map((value) => {
            if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
            const entry = value as Record<string, unknown>;
            return {
              ...entry,
              lists: entry.lists ?? entry.collections,
              updatedAt: entry.updatedAt ?? entry.addedAt,
            };
          });
        }
        records = normalizeStoredRecords(legacyRecords, now());
        persist(records);
        return records;
      }

      if (version === 0) {
        const legacy = stored as unknown as LegacyLibraryV0;
        const items = Array.isArray(legacy.items) ? legacy.items : Array.isArray(legacy.records) ? legacy.records : [];
        records = normalizeStoredRecords(
          items.map((item) => migrateLegacyRecord(item, now())).filter(
            (item): item is PersonalLibraryRecord => item !== null,
          ),
          now(),
        );
        persist(records);
        return records;
      }
    }

    if (Array.isArray(parsed)) {
      records = normalizeStoredRecords(parsed, now());
      persist(records);
      return records;
    }
    records = [];
    return records;
  };

  return {
    read() {
      return cloneRecords(load());
    },

    refresh() {
      loaded = false;
      readOnly = false;
      records = [];
      return cloneRecords(load());
    },

    add(input) {
      const rawUrl = typeof input.url === "string" ? input.url.trim() : "";
      const name = input.name.trim();
      const lists = normalizeLists(input.lists);
      if (!rawUrl) throw new TypeError("A content URL is required.");
      if (!name) throw new TypeError("A title is required.");
      if (!Array.isArray(input.lists) || lists.length !== input.lists.length || lists.length === 0) {
        throw new TypeError("At least one supported personal-library list is required.");
      }
      if (input.image !== undefined && typeof input.image !== "string") {
        throw new TypeError("Artwork must be a string.");
      }
      const timestamp = now();
      const normalized = normalizePersonalLibraryRecord({
        ...input,
        url: rawUrl,
        name,
        image: input.image ?? "",
        lists,
        addedAt: timestamp,
        updatedAt: timestamp,
      }, timestamp);
      if (!normalized) throw new TypeError("The saved content identity is invalid.");

      const current = load().find((record) => sameMediaIdentity(record, normalized));
      const record = current
        ? mergePersonalLibraryRecords(current, normalized)
        : normalized;
      record.updatedAt = timestamp;
      persist([
        record,
        ...load().filter((existing) => !sameMediaIdentity(existing, normalized)),
      ]);
      return cloneRecord(record);
    },

    update(target, changes) {
      const current = findPersonalLibraryRecord(load(), target);
      if (!current) return null;
      const nextName = changes.name === undefined ? current.name : changes.name.trim();
      const nextImage = changes.image === undefined ? current.image : changes.image;
      const nextLists = changes.lists === undefined ? current.lists : normalizeLists(changes.lists);
      if (!nextName) throw new TypeError("A title cannot be empty.");
      if (typeof nextImage !== "string") throw new TypeError("Artwork must be a string.");
      if (
        changes.lists !== undefined &&
        (!Array.isArray(changes.lists) || nextLists.length !== changes.lists.length || nextLists.length === 0)
      ) {
        throw new TypeError("At least one supported personal-library list is required.");
      }
      const updated: PersonalLibraryRecord = {
        ...current,
        name: nextName,
        image: nextImage,
        lists: [...nextLists],
        updatedAt: now(),
      };
      persist(load().map((record) => sameMediaIdentity(record, current) ? updated : record));
      return cloneRecord(updated);
    },

    remove(target) {
      const current = load();
      const existing = findPersonalLibraryRecord(current, target);
      if (!existing) return false;
      const next = current.filter((record) => !sameMediaIdentity(record, existing));
      persist(next);
      return true;
    },
  };
}

const personalLibraryStores = new Map<string, PersonalLibraryStore>();
function personalLibraryStoreFor(accountId = getCurrentAccountId()): PersonalLibraryStore {
  const existing = personalLibraryStores.get(accountId);
  if (existing) return existing;
  const scoped = getAccountStorage(accountId);
  const storage: PersonalLibraryStorage = {
    getItem(key) {
      // A damaged import journal must not read as an empty library.
      try { return readBackupConsistentValue(scoped, key); } catch { return scoped.getItem(key); }
    },
    setItem(key, value) { scoped.setItem(key, value); },
  };
  const store = createPersonalLibraryStore(storage);
  personalLibraryStores.set(accountId, store);
  if (typeof window !== "undefined") {
    const profileKey = "a3:account:" + accountId + ":personal-library";
    const refresh = (event?: StorageEvent) => {
      if (event && event.key !== profileKey && event.key !== "a3:accounts" && event.key !== null) return;
      store.refresh();
      window.dispatchEvent(new Event("anime3rb:personal-library-change"));
    };
    window.addEventListener("storage", refresh);
    window.addEventListener(ACCOUNT_CHANGE_EVENT, () => refresh());
  }
  return store;
}
export const readPersonalLibrary = (accountId?: string) => personalLibraryStoreFor(accountId).read();
export const addPersonalLibraryRecord = (input: PersonalLibraryRecordInput, accountId?: string) =>
  personalLibraryStoreFor(accountId).add(input);
export const updatePersonalLibraryRecord = (url: string, changes: PersonalLibraryRecordUpdate, accountId?: string) =>
  personalLibraryStoreFor(accountId).update(url, changes);
export const removePersonalLibraryRecord = (target: PersonalLibraryTarget, accountId?: string) =>
  personalLibraryStoreFor(accountId).remove(target);
