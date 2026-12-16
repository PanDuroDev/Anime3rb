/**
 * The browser keeps localStorage in memory and writes it to disk when it
 * likes: at most about 10 MB an hour, so with a long history an hour of saves
 * could wait. When the app or the device went off before that, they were lost:
 * positions went back, and removed cards returned.
 *
 * Profile data is therefore also written here, in IndexedDB, at once. At the
 * next start whatever localStorage missed is put back into it, and the rest is
 * deleted. SEQUENCE_KEY says how far localStorage got: it is written after
 * each change, and the browser keeps that order on disk.
 */

const DB_NAME = "anime3rb-journal";
const STORE = "writes";
const SEQUENCE_KEY = "a3:write-sequence";
const PATCH_PREFIX = "patch|";
/** A start never waits longer than this for the journal. */
const REPLAY_TIMEOUT_MS = 3000;

/** A whole value, or null for a deleted one. */
type Full = { key: string; seq: number; value: string | null };
/** What differs from the whole value `base`: a history is long, and a save changes one row of it. */
type Patch = { key: string; seq: number; base: number; start: number; end: number; text: string };
type Entry = Full | Patch;

let database: Promise<IDBDatabase> | null = null;
let sequence = 0;
let fulls = new Map<string, Full>();
let pending = new Map<string, Full>();
let writing: Promise<void> | null = null;

function open(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "key" });
    request.onsuccess = () => {
      request.result.onclose = () => { database = null; };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
  database.catch(() => { database = null; });
  return database;
}

async function change(run: (store: IDBObjectStore) => void): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    // Strict: on the disk itself, so a power cut can't take it back.
    const transaction = db.transaction(STORE, "readwrite", { durability: "strict" });
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
    run(transaction.objectStore(STORE));
  });
}

export function patchFor(base: Full, next: Full): Patch | null {
  if (base.value === null || next.value === null) return null;
  const [before, after] = [base.value, next.value];
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before.charCodeAt(start) === after.charCodeAt(start)) start += 1;
  let end = 0;
  while (end < shorter - start && before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)) end += 1;
  const text = after.slice(start, after.length - end);
  return text.length * 2 < after.length
    ? { key: PATCH_PREFIX + next.key, seq: next.seq, base: base.seq, start, end, text }
    : null;
}

export function applyPatch(base: string, patch: Patch): string {
  return base.slice(0, patch.start) + patch.text + base.slice(base.length - patch.end);
}

async function writePending(): Promise<void> {
  while (pending.size) {
    const batch = [...pending.values()];
    pending = new Map();
    const written: Full[] = [];
    try {
      await change((store) => {
        for (const next of batch) {
          const base = fulls.get(next.key);
          const patch = base && patchFor(base, next);
          if (patch) {
            store.put(patch);
          } else {
            store.put(next);
            store.delete(PATCH_PREFIX + next.key);
            written.push(next);
          }
        }
      });
      for (const full of written) fulls.set(full.key, full);
    } catch {
      // localStorage still has it. The next change starts from a whole value.
      for (const { key } of batch) fulls.delete(key);
    }
  }
}

function record(storage: Storage, key: string, value: string | null): void {
  if (typeof indexedDB === "undefined") return;
  sequence = Math.max(sequence, Number(storage.getItem(SEQUENCE_KEY)) || 0) + 1;
  try {
    storage.setItem(SEQUENCE_KEY, String(sequence));
  } catch {
    // Full: the journal's number stays ahead, which only repeats this change.
  }
  pending.set(key, { key, seq: sequence, value });
  // Changes made together are written together.
  writing ??= Promise.resolve().then(writePending).finally(() => { writing = null; });
}

/** localStorage whose changes survive the app being closed at any moment. */
export function journaled(storage: Storage): Storage {
  return {
    get length() { return storage.length; },
    key: (index) => storage.key(index),
    getItem: (key) => storage.getItem(key),
    clear: () => storage.clear(),
    setItem(key, value) {
      storage.setItem(key, value);
      record(storage, key, value);
    },
    removeItem(key) {
      if (storage.getItem(key) === null) return;
      storage.removeItem(key);
      record(storage, key, null);
    },
  };
}

/** Resolves when every change so far is on disk. */
export async function journalWritten(): Promise<void> {
  while (writing) await writing;
}

async function replay(storage: Storage, expired: () => boolean): Promise<void> {
  const db = await open();
  const entries = await new Promise<Entry[]>((resolve, reject) => {
    const request = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result as Entry[]);
    request.onerror = () => reject(request.error);
  });
  // The app has started without it, and may have saved newer data since.
  if (expired()) return;
  const reached = Number(storage.getItem(SEQUENCE_KEY)) || 0;
  const patches = new Map(entries.filter((entry): entry is Patch => "base" in entry).map((patch) => [patch.key, patch]));
  const missed: Full[] = [];
  const settled: string[] = [];
  for (const full of entries) {
    if ("base" in full) continue;
    const patch = patches.get(PATCH_PREFIX + full.key);
    const current = patch && patch.base === full.seq && full.value !== null
      ? { key: full.key, seq: patch.seq, value: applyPatch(full.value, patch) }
      : full;
    if (current.seq > reached) missed.push(current);
    else settled.push(full.key, PATCH_PREFIX + full.key);
  }
  missed.sort((left, right) => left.seq - right.seq);
  for (const { key, seq, value } of missed) {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
    storage.setItem(SEQUENCE_KEY, String(seq));
    sequence = seq;
  }
  if (settled.length) await change((store) => settled.forEach((key) => store.delete(key)));
}

/** Call once at startup, before anything reads profile data. */
export async function replayJournal(storage: Storage = localStorage): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(() => { expired = true; resolve(); }, REPLAY_TIMEOUT_MS);
  });
  await Promise.race([replay(storage, () => expired).catch(() => undefined), limit]);
  clearTimeout(timer);
}

export function resetJournalForTests(): void {
  database = null;
  sequence = 0;
  fulls = new Map();
  pending = new Map();
}
