/*
 * One profile on several devices, through a file that each of them reads and
 * writes in turn (google-sync.ts). Every record has the time it last changed,
 * and the newer one wins. A removal is a record too, without a value: a record
 * that is merely missing from the file was never sent, or was lost when two
 * devices wrote at once, and is sent again. Nothing here touches storage.
 */

export type SyncItem = { at: number; value?: unknown };
export type SyncItems = Record<string, SyncItem>;
/** What this device knew after its last sync: when each record changed, and a short name for its value (none if removed). */
export type KnownItems = Record<string, [at: number, mark?: string]>;

/** Removals are forgotten after a year, when every device in use has heard of them. */
const REMOVAL_KEPT_MS = 365 * 24 * 60 * 60_000;

export const SYNC_FORMAT = "kurogane-sync";
export const SYNC_VERSION = 1;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The same text for the same value, whatever the order of its fields. */
function stableText(value: unknown): string {
  return JSON.stringify(value, (_, part: unknown) =>
    isObject(part) ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1))) : part) ?? "";
}

/** A short name for a text: 53 bits, so thousands of records don't meet by chance. */
export function shortName(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const markOf = (value: unknown) => shortName(stableText(value));
const isRemoved = (item: SyncItem) => item.value === undefined;

/** What to remember about the records as they are now; `items` says when each one changed. */
export function rememberItems(local: SyncItems, items: SyncItems): KnownItems {
  const known: KnownItems = {};
  for (const [key, item] of Object.entries(items)) if (isRemoved(item)) known[key] = [item.at];
  for (const [key, item] of Object.entries(local)) known[key] = [items[key]?.at ?? item.at, markOf(item.value)];
  return known;
}

/** This device's records with the time each one changed, and the removals made since the last sync. */
export function stampItems(local: SyncItems, known: KnownItems | null, now: number): SyncItems {
  const items: SyncItems = {};
  for (const [key, { at, value }] of Object.entries(local)) {
    const before = known?.[key];
    const own = Math.min(at, now);
    items[key] = {
      value,
      at: !before ? own
        : before[1] === markOf(value) ? before[0]
        // A record without a time of its own (at 0) changed some time before now.
        : Math.max(own || now, before[0] + 1),
    };
  }
  for (const [key, [at, mark]] of Object.entries(known ?? {})) {
    if (!(key in local)) items[key] = { at: mark === undefined ? at : Math.max(now, at + 1) };
  }
  return items;
}

export type Merged = {
  items: SyncItems;
  /** The file lacks something of this device. */
  toSend: boolean;
  /** This device lacks something of the file. */
  toKeep: boolean;
};

/**
 * Both sides in one. On a device's first sync (`first`) its own records are
 * never removed by the file, and `join` can keep something of both.
 */
export function mergeItems(
  ours: SyncItems,
  theirs: SyncItems,
  { first, now, join }: { first: boolean; now: number; join?: (key: string, ours: unknown, theirs: unknown) => unknown },
): Merged {
  const items: SyncItems = {};
  let toSend = false;
  let toKeep = false;
  for (const key of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
    const our = ours[key];
    const their = theirs[key];
    const at = Math.max(our?.at ?? 0, their?.at ?? 0);
    if ([our, their].every((item) => !item || isRemoved(item)) && at < now - REMOVAL_KEPT_MS) continue;
    if (!their) {
      items[key] = our;
      toSend = true;
    } else if (!our) {
      items[key] = their;
      toKeep ||= !isRemoved(their);
    } else if (isRemoved(our) ? isRemoved(their) : !isRemoved(their) && markOf(our.value) === markOf(their.value)) {
      items[key] = their;
    } else if (first && !isRemoved(our) && isRemoved(their)) {
      items[key] = { ...our, at: at + 1 };
      toSend = true;
    } else if (first && join && !isRemoved(our) && !isRemoved(their)) {
      const value = join(key, our.value, their.value);
      items[key] = { at: at + 1, value };
      toSend ||= markOf(value) !== markOf(their.value);
      toKeep ||= markOf(value) !== markOf(our.value);
      if (markOf(value) === markOf(their.value)) items[key] = their;
    } else if (our.at > their.at) {
      items[key] = our;
      toSend = true;
    } else {
      items[key] = their;
      toKeep = true;
    }
  }
  return { items, toSend, toKeep };
}

export const writeSyncFile = (items: SyncItems): string =>
  JSON.stringify({ format: SYNC_FORMAT, version: SYNC_VERSION, items });

/** Records this version doesn't know stay in the file as they are. */
export function readSyncFile(text: string, now: number): SyncItems {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error("The copy in Google Drive is damaged.");
  }
  if (!isObject(file) || file.format !== SYNC_FORMAT || typeof file.version !== "number" || !isObject(file.items)) {
    throw new Error("The copy in Google Drive is damaged.");
  }
  if (file.version > SYNC_VERSION) {
    throw new Error("A newer Kurogane wrote the copy in Google Drive. Update the app on this device.");
  }
  const items: SyncItems = {};
  for (const [key, item] of Object.entries(file.items)) {
    if (!isObject(item) || typeof item.at !== "number" || !Number.isFinite(item.at) || item.at < 0) continue;
    // A clock that was ahead must not win for years.
    const at = Math.min(item.at, now);
    items[key] = item.value === undefined ? { at } : { at, value: item.value };
  }
  return items;
}
