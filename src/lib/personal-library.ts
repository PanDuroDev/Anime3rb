import { animeSlugFromUrl } from "./routes";

export const PERSONAL_LIBRARY_STORAGE_KEY = "anime3rb:personal-library";
export const PERSONAL_LIBRARY_VERSION = 1 as const;
export type AnimeCollection = "favorites" | "watchlist";
export type LibraryAnimeInput = { url: string; name?: string; image?: string };
export type PersonalLibraryRecord = {
  id: string;
  url: string;
  name: string;
  image: string;
  collections: AnimeCollection[];
  createdAt: number;
  updatedAt: number;
};
export type PersonalLibraryState = {
  version: typeof PERSONAL_LIBRARY_VERSION;
  records: PersonalLibraryRecord[];
};

const EMPTY_LIBRARY: PersonalLibraryState = { version: PERSONAL_LIBRARY_VERSION, records: [] };
const COLLECTIONS = new Set<AnimeCollection>(["favorites", "watchlist"]);
const listeners = new Set<() => void>();
let listeningForStorage = false;

function getStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function canonicalIdentity(url: string): { id: string; url: string } | null {
  const id = animeSlugFromUrl(url);
  return id ? { id, url: "https://anime3rb.com/titles/" + id } : null;
}

function resolveId(value: string): string | null {
  const slug = animeSlugFromUrl(value);
  if (slug) return slug;
  return /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/i.test(value)
    ? value.toLowerCase()
    : null;
}

function safeTimestamp(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

function safeText(value: unknown, fallback: string, maximum: number): string {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, maximum) : fallback;
}

function parseRecord(value: unknown): PersonalLibraryRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.url !== "string") return null;
  const identity = canonicalIdentity(item.url);
  if (!identity) return null;

  const collections = Array.isArray(item.collections)
    ? [...new Set(item.collections.filter(
        (entry): entry is AnimeCollection =>
          typeof entry === "string" && COLLECTIONS.has(entry as AnimeCollection),
      ))]
    : [];
  if (collections.length === 0) return null;

  return {
    id: identity.id,
    url: identity.url,
    name: safeText(item.name, identity.id.replace(/-/g, " "), 300),
    image: typeof item.image === "string" ? item.image.slice(0, 4096) : "",
    collections,
    createdAt: safeTimestamp(item.createdAt),
    updatedAt: safeTimestamp(item.updatedAt),
  };
}

/** Decode stored data defensively. Unknown versions and malformed JSON become an empty library. */
export function decodePersonalLibrary(raw: string | null): PersonalLibraryState {
  if (!raw) return { ...EMPTY_LIBRARY, records: [] };
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return { ...EMPTY_LIBRARY, records: [] };
    const parsed = value as Record<string, unknown>;
    if (parsed.version !== PERSONAL_LIBRARY_VERSION || !Array.isArray(parsed.records)) {
      return { ...EMPTY_LIBRARY, records: [] };
    }

    const records = new Map<string, PersonalLibraryRecord>();
    for (const candidate of parsed.records) {
      const record = parseRecord(candidate);
      if (!record) continue;
      const existing = records.get(record.id);
      if (!existing) {
        records.set(record.id, record);
        continue;
      }
      const newest = record.updatedAt >= existing.updatedAt ? record : existing;
      records.set(record.id, {
        ...newest,
        collections: [...new Set([...existing.collections, ...record.collections])],
        createdAt: Math.min(existing.createdAt, record.createdAt),
        updatedAt: Math.max(existing.updatedAt, record.updatedAt),
      });
    }
    return { version: PERSONAL_LIBRARY_VERSION, records: [...records.values()] };
  } catch {
    return { ...EMPTY_LIBRARY, records: [] };
  }
}

export function readPersonalLibrary(): PersonalLibraryState {
  const storage = getStorage();
  if (!storage) return { ...EMPTY_LIBRARY, records: [] };
  try {
    return decodePersonalLibrary(storage.getItem(PERSONAL_LIBRARY_STORAGE_KEY));
  } catch {
    return { ...EMPTY_LIBRARY, records: [] };
  }
}

function notifySubscribers(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // A view subscriber must not prevent another subscriber from refreshing.
    }
  }
}

function handleStorage(event: StorageEvent): void {
  if (event.key === PERSONAL_LIBRARY_STORAGE_KEY || event.key === null) notifySubscribers();
}

/** Subscribe to same-window updates and changes made by another browser/WebView context. */
export function subscribePersonalLibrary(listener: () => void): () => void {
  listeners.add(listener);
  if (!listeningForStorage && typeof window !== "undefined") {
    window.addEventListener("storage", handleStorage);
    listeningForStorage = true;
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && listeningForStorage && typeof window !== "undefined") {
      window.removeEventListener("storage", handleStorage);
      listeningForStorage = false;
    }
  };
}

function writePersonalLibrary(state: PersonalLibraryState): boolean {
  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.setItem(PERSONAL_LIBRARY_STORAGE_KEY, JSON.stringify(state));
    notifySubscribers();
    return true;
  } catch {
    return false;
  }
}

export function listAnimeInCollection(
  library: PersonalLibraryState,
  collection: AnimeCollection,
): PersonalLibraryRecord[] {
  return library.records
    .filter((record) => record.collections.includes(collection))
    .sort((left, right) => right.updatedAt - left.updatedAt);
}

export function hasAnimeInCollection(
  library: PersonalLibraryState,
  collection: AnimeCollection,
  urlOrId: string,
): boolean {
  const id = resolveId(urlOrId);
  return id !== null && library.records.some(
    (record) => record.id === id && record.collections.includes(collection),
  );
}

/** Add or update an anime in a collection, using its canonical title slug as the unique key. */
export function addAnimeToCollection(
  collection: AnimeCollection,
  anime: LibraryAnimeInput,
  now = Date.now(),
): boolean {
  const identity = canonicalIdentity(anime.url);
  if (!identity) return false;
  const library = readPersonalLibrary();
  const existing = library.records.find((record) => record.id === identity.id);
  const fallbackName = identity.id.replace(/-/g, " ");
  const name = safeText(anime.name, existing?.name ?? fallbackName, 300);
  const image = typeof anime.image === "string" ? anime.image.slice(0, 4096) : existing?.image ?? "";
  const record: PersonalLibraryRecord = {
    id: identity.id,
    url: identity.url,
    name,
    image: image || existing?.image || "",
    collections: [...new Set([...(existing?.collections ?? []), collection])],
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  return writePersonalLibrary({
    version: PERSONAL_LIBRARY_VERSION,
    records: [record, ...library.records.filter((item) => item.id !== identity.id)],
  });
}

/** Update available display metadata without changing collection membership. */
export function updateAnimeInLibrary(
  url: string,
  updates: Partial<Pick<PersonalLibraryRecord, "name" | "image">>,
  now = Date.now(),
): boolean {
  const identity = canonicalIdentity(url);
  if (!identity) return false;
  const library = readPersonalLibrary();
  const existing = library.records.find((record) => record.id === identity.id);
  if (!existing) return false;
  const record: PersonalLibraryRecord = {
    ...existing,
    name: safeText(updates.name, existing.name, 300),
    image: typeof updates.image === "string" ? updates.image.slice(0, 4096) : existing.image,
    updatedAt: now,
  };
  return writePersonalLibrary({
    version: PERSONAL_LIBRARY_VERSION,
    records: [record, ...library.records.filter((item) => item.id !== identity.id)],
  });
}

/** Remove one collection membership; retain the record while another collection still uses it. */
export function removeAnimeFromCollection(
  collection: AnimeCollection,
  urlOrId: string,
  now = Date.now(),
): boolean {
  const id = resolveId(urlOrId);
  if (!id) return false;
  const library = readPersonalLibrary();
  const existing = library.records.find((record) => record.id === id);
  if (!existing || !existing.collections.includes(collection)) return true;
  const collections = existing.collections.filter((entry) => entry !== collection);
  const records = collections.length
    ? [{ ...existing, collections, updatedAt: now }, ...library.records.filter((record) => record.id !== id)]
    : library.records.filter((record) => record.id !== id);
  return writePersonalLibrary({ version: PERSONAL_LIBRARY_VERSION, records });
}
