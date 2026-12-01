export const PERSONAL_LIBRARY_STORAGE_KEY = "a3:personal-library";
export const PERSONAL_LIBRARY_VERSION = 1;

export type PersonalLibraryList = "favorites" | "watchlist";

export interface PersonalLibraryRecord {
  /** Canonical Anime3rb title URL; also serves as the stable record identity. */
  url: string;
  name: string;
  image: string;
  lists: PersonalLibraryList[];
  addedAt: number;
  updatedAt: number;
}

export interface PersonalLibraryRecordInput {
  url: string;
  name: string;
  image?: string;
  lists: readonly PersonalLibraryList[];
}

export type PersonalLibraryRecordUpdate = Partial<
  Pick<PersonalLibraryRecord, "name" | "image" | "lists">
>;

export interface PersonalLibraryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface PersonalLibraryStore {
  read(): PersonalLibraryRecord[];
  add(input: PersonalLibraryRecordInput): PersonalLibraryRecord;
  update(
    url: string,
    changes: PersonalLibraryRecordUpdate,
  ): PersonalLibraryRecord | null;
  remove(url: string): boolean;
}

interface StoredLibraryV1 {
  version: 1;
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

/**
 * Anime identity is based on the title route, not display text or artwork.
 * Query strings, fragments, host aliases, and slug casing do not create
 * separate records.
 */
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
    ) {
      return null;
    }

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

function cloneRecord(record: PersonalLibraryRecord): PersonalLibraryRecord {
  return { ...record, lists: [...record.lists] };
}

function normalizeStoredRecord(
  value: unknown,
  fallbackTimestamp: number,
): PersonalLibraryRecord | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }

  const item = value as Record<string, unknown>;
  const url = typeof item.url === "string"
    ? canonicalAnimeLibraryUrl(item.url)
    : null;
  const name = typeof item.name === "string" ? item.name.trim() : "";
  const lists = normalizeLists(item.lists);
  const addedAt = isTimestamp(item.addedAt) ? item.addedAt : fallbackTimestamp;
  const updatedAt = isTimestamp(item.updatedAt) ? item.updatedAt : addedAt;

  if (!url || !name || lists.length === 0) return null;

  return {
    url,
    name,
    image: typeof item.image === "string" ? item.image : "",
    lists,
    addedAt,
    updatedAt,
  };
}

function mergeStoredRecords(
  current: PersonalLibraryRecord,
  incoming: PersonalLibraryRecord,
): PersonalLibraryRecord {
  const latest = incoming.updatedAt >= current.updatedAt ? incoming : current;
  return {
    ...latest,
    url: current.url,
    image: latest.image || current.image,
    lists: [...current.lists, ...incoming.lists.filter(
      (list) => !current.lists.includes(list),
    )],
    addedAt: Math.min(current.addedAt, incoming.addedAt),
    updatedAt: Math.max(current.updatedAt, incoming.updatedAt),
  };
}

function normalizeStoredRecords(
  values: unknown[],
  fallbackTimestamp: number,
): PersonalLibraryRecord[] {
  const records = new Map<string, PersonalLibraryRecord>();

  for (const value of values) {
    const record = normalizeStoredRecord(value, fallbackTimestamp);
    if (!record) continue;

    const current = records.get(record.url);
    records.set(
      record.url,
      current ? mergeStoredRecords(current, record) : record,
    );
  }

  return [...records.values()].sort(
    (left, right) => right.updatedAt - left.updatedAt,
  );
}

function migrateLegacyRecord(
  value: unknown,
  now: number,
): PersonalLibraryRecord | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }

  const item = value as Record<string, unknown>;
  const lists = normalizeLists(item.lists);

  if (item.favorite === true && !lists.includes("favorites")) {
    lists.push("favorites");
  }
  if (item.watchlist === true && !lists.includes("watchlist")) {
    lists.push("watchlist");
  }

  const addedAt = isTimestamp(item.addedAt)
    ? item.addedAt
    : isTimestamp(item.createdAt)
      ? item.createdAt
      : now;
  const updatedAt = isTimestamp(item.updatedAt) ? item.updatedAt : addedAt;

  return normalizeStoredRecord(
    {
      url: item.url ?? item.animeUrl,
      name: item.name ?? item.title,
      image: item.image ?? item.posterUrl ?? "",
      lists,
      addedAt,
      updatedAt,
    },
    now,
  );
}

function cloneRecords(records: readonly PersonalLibraryRecord[]) {
  return records.map(cloneRecord);
}

/**
 * Creates an isolated data store. Passing a storage adapter keeps the model
 * independent from React, Tauri commands, and scraper response types.
 */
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
      throw new Error(
        "Personal library data was written by a newer app version and is read-only.",
      );
    }

    records = cloneRecords(nextRecords);
    const payload: StoredLibraryV1 = {
      version: PERSONAL_LIBRARY_VERSION,
      records: cloneRecords(records),
    };

    try {
      storage.setItem(key, JSON.stringify(payload));
    } catch {
      // Keep this session's updates in memory when device storage is unavailable.
    }
  };

  const load = (): PersonalLibraryRecord[] => {
    if (loaded) return records;
    loaded = true;

    let serialized: string | null;
    try {
      serialized = storage.getItem(key);
    } catch {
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
      records = [];
      return records;
    }

    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const stored = parsed as Record<string, unknown>;

      if (
        typeof stored.version === "number" &&
        stored.version > PERSONAL_LIBRARY_VERSION
      ) {
        // Never overwrite data that a newer application understands.
        readOnly = true;
        records = [];
        return records;
      }

      if (stored.version === PERSONAL_LIBRARY_VERSION) {
        if (Array.isArray(stored.records)) {
          records = normalizeStoredRecords(stored.records, now());
          return records;
        }

        // An earlier unmerged Watchlist draft used "entries" and "collections"
        // under the same version number. Normalize it to the shared "records"
        // contract before any subsequent write can replace that data.
        if (Array.isArray(stored.entries)) {
          const compatibleRecords = stored.entries.map((value) => {
            if (typeof value !== "object" || value === null || Array.isArray(value)) {
              return value;
            }
            const entry = value as Record<string, unknown>;
            return {
              url: entry.url,
              name: entry.name,
              image: entry.image,
              lists: entry.lists ?? entry.collections,
              addedAt: entry.addedAt,
              updatedAt: entry.updatedAt ?? entry.addedAt,
            };
          });
          records = normalizeStoredRecords(compatibleRecords, now());
          persist(records);
          return records;
        }

        records = [];
        return records;
      }

      if (stored.version === 0) {
        const legacy = stored as unknown as LegacyLibraryV0;
        const items = Array.isArray(legacy.items)
          ? legacy.items
          : Array.isArray(legacy.records)
            ? legacy.records
            : [];
        records = normalizeStoredRecords(
          items.map((item) => migrateLegacyRecord(item, now()))
            .filter((item): item is PersonalLibraryRecord => item !== null),
          now(),
        );
        persist(records);
        return records;
      }
    }

    // Early unversioned records are normalized and stored in the current format.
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

    add(input) {
      const url = canonicalAnimeLibraryUrl(input.url);
      const name = input.name.trim();
      const lists = normalizeLists(input.lists);

      if (!url) throw new TypeError("A valid Anime3rb title URL is required.");
      if (!name) throw new TypeError("An anime title is required.");
      if (!Array.isArray(input.lists) || lists.length !== input.lists.length || lists.length === 0) {
        throw new TypeError("At least one supported personal-library list is required.");
      }
      if (input.image !== undefined && typeof input.image !== "string") {
        throw new TypeError("Anime artwork must be a string.");
      }

      const timestamp = now();
      const incoming: PersonalLibraryRecord = {
        url,
        name,
        image: input.image ?? "",
        lists,
        addedAt: timestamp,
        updatedAt: timestamp,
      };
      const current = load().find((record) => record.url === url);
      const record = current
        ? {
            ...current,
            name: incoming.name,
            image: incoming.image || current.image,
            lists: [
              ...current.lists,
              ...incoming.lists.filter((list) => !current.lists.includes(list)),
            ],
            updatedAt: timestamp,
          }
        : incoming;

      persist([
        record,
        ...load().filter((existing) => existing.url !== url),
      ]);
      return cloneRecord(record);
    },

    update(urlValue, changes) {
      const url = canonicalAnimeLibraryUrl(urlValue);
      if (!url) return null;

      const current = load().find((record) => record.url === url);
      if (!current) return null;

      const nextName = changes.name === undefined ? current.name : changes.name.trim();
      const nextImage = changes.image === undefined ? current.image : changes.image;
      const nextLists = changes.lists === undefined
        ? current.lists
        : normalizeLists(changes.lists);

      if (!nextName) throw new TypeError("An anime title cannot be empty.");
      if (typeof nextImage !== "string") throw new TypeError("Anime artwork must be a string.");
      if (
        changes.lists !== undefined &&
        (!Array.isArray(changes.lists) ||
          nextLists.length !== changes.lists.length ||
          nextLists.length === 0)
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
      persist(load().map((record) => record.url === url ? updated : record));
      return cloneRecord(updated);
    },

    remove(urlValue) {
      const url = canonicalAnimeLibraryUrl(urlValue);
      if (!url) return false;

      const current = load();
      const next = current.filter((record) => record.url !== url);
      if (next.length === current.length) return false;

      persist(next);
      return true;
    },
  };
}

const browserStorage: PersonalLibraryStorage = {
  getItem(key) {
    try {
      return typeof globalThis.localStorage === "undefined"
        ? null
        : globalThis.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    globalThis.localStorage.setItem(key, value);
  },
};

const defaultPersonalLibraryStore = createPersonalLibraryStore(browserStorage);

export const readPersonalLibrary = () => defaultPersonalLibraryStore.read();
export const addPersonalLibraryRecord = (input: PersonalLibraryRecordInput) =>
  defaultPersonalLibraryStore.add(input);
export const updatePersonalLibraryRecord = (
  url: string,
  changes: PersonalLibraryRecordUpdate,
) => defaultPersonalLibraryStore.update(url, changes);
export const removePersonalLibraryRecord = (url: string) =>
  defaultPersonalLibraryStore.remove(url);
