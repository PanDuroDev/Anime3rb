import { useSyncExternalStore } from "react";
import {
  ACCOUNT_CHANGE_EVENT,
  announceAccountChange,
  createAccount,
  getAccountsStatus,
  getAccountStorage,
  getCurrentAccountId,
  GOOGLE_SYNC_KEY,
  type LocalAccount,
} from "./accounts";
import { PROGRESS_STORAGE_KEY } from "./api";
import { applyBackup, type BackupData } from "./backup";
import { readBackupConsistentValue } from "./backup-transaction.ts";
import {
  askRust,
  connectGoogle,
  forgetGoogle,
  GoogleCancelledError,
  GoogleReconnectError,
  googleAvailable,
  googleToken,
  type GooglePerson,
} from "./google-link.ts";
import { mediaIdentityKey, playbackIdentityKey, sameMediaIdentity } from "./media-identity";
import { itemId } from "./music-api";
import { cleanSavedMusic, LIKED_KEY } from "./music-library";
import {
  mergePersonalLibraryRecords,
  normalizePersonalLibraryRecord,
  PERSONAL_LIBRARY_STORAGE_KEY,
  PERSONAL_LIBRARY_VERSION,
  type PersonalLibraryRecord,
} from "./personal-library";
import { cleanPreferences, DEFAULT_PREFERENCES, PREFERENCES_STORAGE_KEY, type PreferenceKey } from "./preferences";
import { readProfileData } from "./profile-data";
import { MAX_PROGRESS_RECORDS, normalizeStoredProgress, PROGRESS_STORAGE_VERSION, type StoredProgress } from "./progress-store";
import {
  mergeItems,
  readSyncFile,
  rememberItems,
  shortName,
  stampItems,
  writeSyncFile,
  type KnownItems,
  type SyncItems,
} from "./sync-merge.ts";
import { errorText } from "./text.ts";
import { isRecord } from "./values.ts";

/*
 * A profile's history, saved titles, liked songs and settings, kept the same
 * on every device of its person through one file in their own Google Drive.
 * The profile on the device stays whole without it. Downloads, the password,
 * the picture, the volume, the theme and pinned texts stay on the device.
 */

/** How long between syncs while the app is in use. */
const EVERY_MS = 5 * 60_000;
const START_AFTER_MS = 5_000;

type Link = {
  email: string;
  name: string;
  /** The file as it was when both sides were last the same; null when something is still to be sent. */
  revision: string | null;
  syncedAt: number | null;
  /** Null until the first sync. */
  known: KnownItems | null;
  /** Only the person can go on from here: sign in again, or say that a deleted copy is wanted again. */
  stopped?: "reconnect" | "deleted";
};

/** These suit a device, not a person. */
const DEVICE_SETTINGS: readonly PreferenceKey[] = ["theme", "locale", "desktopHalo"];
const SETTINGS = (Object.keys(DEFAULT_PREFERENCES) as PreferenceKey[]).filter((key) => !DEVICE_SETTINGS.includes(key));

/* ---------- The profile as records ---------- */

/** Refuses to sync data it cannot read: it would look as if everything had been removed. */
function checkReadable(accountId: string): void {
  const storage = getAccountStorage(accountId);
  for (const [key, newest] of [
    [PROGRESS_STORAGE_KEY, PROGRESS_STORAGE_VERSION],
    [PERSONAL_LIBRARY_STORAGE_KEY, PERSONAL_LIBRARY_VERSION],
    [LIKED_KEY, null],
    [PREFERENCES_STORAGE_KEY, null],
    ["a3:track-preferences", null],
  ] as const) {
    const text = readBackupConsistentValue(storage, key);
    if (text === null) continue;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error("Some of this profile's data is damaged, so it was not synced.");
    }
    if (newest !== null && isRecord(value) && typeof value.version === "number" && value.version > newest) {
      throw new Error("This profile's data is from a newer Kurogane. Update the app.");
    }
  }
}

const libraryKey = (record: PersonalLibraryRecord) => `l:${shortName(mediaIdentityKey(record, record.url))}`;

function readItems(data: BackupData): SyncItems {
  const items: SyncItems = {};
  for (const entry of data.progress) items[`p:${shortName(playbackIdentityKey(entry, entry.url))}`] = { at: entry.at, value: entry };
  for (const record of data.library) items[libraryKey(record)] = { at: record.updatedAt, value: record };
  for (const saved of data.likedMusic ?? []) items[`m:${shortName(itemId(saved.item))}`] = { at: saved.savedAt, value: saved };
  for (const key of SETTINGS) items[`s:${key}`] = { at: 0, value: data.preferences[key] };
  for (const [provider, value] of Object.entries(data.trackPreferences)) items[`t:${provider}`] = { at: 0, value };
  return items;
}

function writeItems(items: SyncItems, current: BackupData): BackupData {
  const progress: StoredProgress[] = [];
  const library: PersonalLibraryRecord[] = [];
  const liked: unknown[] = [];
  const settings: Record<string, unknown> = { ...current.preferences };
  const trackPreferences: BackupData["trackPreferences"] = {};
  for (const [key, { value }] of Object.entries(items)) {
    if (value === undefined) continue;
    const name = key.slice(2);
    if (key.startsWith("p:")) {
      const entry = normalizeStoredProgress(value);
      if (entry) progress.push(entry);
    } else if (key.startsWith("l:")) {
      const record = normalizePersonalLibraryRecord(value, 0);
      if (record) library.push(record);
    } else if (key.startsWith("m:")) liked.push(value);
    else if (key.startsWith("s:")) {
      if ((SETTINGS as string[]).includes(name)) settings[name] = value;
    } else if (key.startsWith("t:")) trackPreferences[name] = value as BackupData["trackPreferences"][string];
  }
  return {
    ...current,
    preferences: cleanPreferences(settings),
    progress: progress.sort((a, b) => b.at - a.at).slice(0, MAX_PROGRESS_RECORDS),
    library: library.sort((a, b) => b.updatedAt - a.updatedAt),
    likedMusic: cleanSavedMusic(liked).sort((a, b) => b.savedAt - a.savedAt),
    trackPreferences,
  };
}

/** The first time two devices meet, a title keeps its lists from both. */
function joinFirst(key: string, ours: unknown, theirs: unknown): unknown {
  if (key.startsWith("s:") || key.startsWith("t:")) return theirs;
  if (key.startsWith("l:")) {
    const [our, their] = [ours, theirs].map((value) => normalizePersonalLibraryRecord(value, 0));
    if (our && their) {
      const [older, newer] = our.updatedAt > their.updatedAt ? [their, our] : [our, their];
      return mergePersonalLibraryRecords(older, newer);
    }
  }
  const when = (value: unknown) => {
    const { at, savedAt, updatedAt } = value as Record<string, number | undefined>;
    return at ?? savedAt ?? updatedAt ?? 0;
  };
  return when(ours) > when(theirs) ? ours : theirs;
}

/**
 * One title saved from two providers on two devices has two names in the file,
 * but is one title here. Kept apart, the other would bring it back after it is
 * removed. Answers whether there were any.
 */
function joinDoubles(items: SyncItems): boolean {
  let found = false;
  const seen: { key: string; record: PersonalLibraryRecord }[] = [];
  for (const key of Object.keys(items)) {
    const item = items[key];
    const record = key.startsWith("l:") && item.value !== undefined ? normalizePersonalLibraryRecord(item.value, 0) : null;
    if (!record) continue;
    const same = seen.find((other) => sameMediaIdentity(other.record, record));
    if (!same) {
      seen.push({ key, record });
      continue;
    }
    const at = Math.max(item.at, items[same.key].at) + 1;
    const [older, newer] = same.record.updatedAt > record.updatedAt ? [record, same.record] : [same.record, record];
    const joined = mergePersonalLibraryRecords(older, newer);
    const name = libraryKey(joined);
    items[key] = { at };
    items[same.key] = { at };
    items[name] = { at, value: joined };
    Object.assign(same, { key: name, record: joined });
    found = true;
  }
  return found;
}

/* ---------- The link ---------- */

function readLink(accountId: string): Link | null {
  try {
    const link: unknown = JSON.parse(getAccountStorage(accountId).getItem(GOOGLE_SYNC_KEY) ?? "null");
    return isRecord(link) && typeof link.email === "string" ? link as unknown as Link : null;
  } catch {
    return null;
  }
}

function writeLink(accountId: string, link: Link): void {
  getAccountStorage(accountId).setItem(GOOGLE_SYNC_KEY, JSON.stringify(link));
}

export type GoogleSync = {
  link: Pick<Link, "email" | "name" | "syncedAt" | "stopped"> | null;
  syncing: boolean;
  problem: string | null;
};

let activity: { accountId: string; syncing: boolean; problem: string | null } | null = null;
let snapshot: GoogleSync | null = null;
const listeners = new Set<() => void>();

function changed(): void {
  snapshot = null;
  listeners.forEach((listener) => listener());
}

function readSync(): GoogleSync {
  if (!snapshot) {
    const accountId = getCurrentAccountId();
    const own = activity?.accountId === accountId ? activity : null;
    snapshot = { link: readLink(accountId), syncing: own?.syncing ?? false, problem: own?.problem ?? null };
  }
  return snapshot;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener(ACCOUNT_CHANGE_EVENT, changed);
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    window.removeEventListener(ACCOUNT_CHANGE_EVENT, changed);
    // Nobody hears of a switched profile until the next reader, who looks again.
    snapshot = null;
  };
}

export const useGoogleSync = (): GoogleSync => useSyncExternalStore(subscribe, readSync, readSync);

/* ---------- Syncing ---------- */

type DriveCopy = { file: string | null; revision: string | null; contents: string | null };

async function sync(profile: string, link: Link): Promise<void> {
  const token = await googleToken(link.email);
  const read = (known: string | null) => askRust<DriveCopy>("google_sync_read", { profile, token, known });
  /** The profile was switched, deleted or disconnected meanwhile: what was read is not for this one. */
  const isOver = () => getCurrentAccountId() !== profile || !readLink(profile);

  checkReadable(profile);
  const first = link.known === null;
  let copy = await read(link.revision);
  if (isOver()) return;
  if (!copy.file && link.syncedAt !== null) {
    writeLink(profile, { ...link, stopped: "deleted" });
    return;
  }
  if (copy.file && copy.contents === null) {
    const known = link.known ?? {};
    const local = stampItems(readItems(readProfileData(profile)), known, Date.now());
    const same = Object.entries(local).every(([key, { at }]) => known[key]?.[0] === at);
    if (same) {
      writeLink(profile, { ...link, syncedAt: Date.now() });
      return;
    }
    copy = await read(null);
    if (isOver()) return;
  }

  // From here to the last line of storage nothing waits, so nothing can change in between.
  const now = Date.now();
  checkReadable(profile);
  const data = readProfileData(profile);
  const ours = stampItems(readItems(data), link.known, now);
  const theirs = copy.contents === null ? {} : readSyncFile(copy.contents, now);
  const merged = mergeItems(ours, theirs, { first, now, join: joinFirst });
  const { items } = merged;
  const doubled = joinDoubles(items);
  const toSend = merged.toSend || doubled;
  if (merged.toKeep || doubled) {
    applyBackup({ ...writeItems(items, data), pinnedTexts: undefined }, getAccountStorage(profile));
    announceAccountChange();
  }
  const synced: Link = {
    ...link,
    known: rememberItems(readItems(readProfileData(profile)), items),
    revision: toSend ? null : copy.revision,
    syncedAt: toSend ? link.syncedAt : now,
  };
  writeLink(profile, synced);
  if (!toSend) return;

  const revision = await askRust<string>("google_sync_write", { profile, token, file: copy.file, contents: writeSyncFile(items) });
  if (!isOver()) writeLink(profile, { ...synced, revision, syncedAt: Date.now() });
}

let running: Promise<void> | null = null;

/** Syncs the open profile if it is connected. Problems are shown, not thrown. */
export function syncNow(): Promise<void> {
  return running ??= (async () => {
    const accountId = getCurrentAccountId();
    const link = readLink(accountId);
    if (!link || link.stopped) return;
    activity = { accountId, syncing: true, problem: null };
    changed();
    let problem: string | null = null;
    try {
      await sync(accountId, link);
    } catch (error) {
      problem = errorText(error);
      const current = readLink(accountId);
      if (error instanceof GoogleReconnectError && current) {
        problem = null;
        try {
          writeLink(accountId, { ...current, stopped: "reconnect" });
        } catch {
          problem = errorText(error);
        }
      }
    }
    activity = { accountId, syncing: false, problem };
  })().finally(() => {
    running = null;
    changed();
  });
}

/** Another profile on this device that syncs with the same Google account. */
function otherProfileOf(email: string, accountId: string): LocalAccount | undefined {
  if (!email) return undefined;
  const status = getAccountsStatus();
  if (status.corrupt) return undefined;
  return status.accounts.find((account) => account.id !== accountId && readLink(account.id)?.email === email);
}

async function refuseShared(person: GooglePerson, accountId: string): Promise<void> {
  const other = otherProfileOf(person.email, accountId);
  if (!other) return;
  await forgetGoogle(accountId);
  throw new Error(`${other.displayName} on this device already syncs with ${person.email}.`);
}

const linkTo = (person: GooglePerson): Link => ({ ...person, revision: null, syncedAt: null, known: null });

/** Connects the open profile. False if the person changed their mind. */
export async function connectSync(): Promise<boolean> {
  const accountId = getCurrentAccountId();
  let person: GooglePerson;
  try {
    person = await connectGoogle(accountId);
  } catch (error) {
    if (error instanceof GoogleCancelledError) return false;
    throw error;
  }
  if (getCurrentAccountId() !== accountId) {
    await forgetGoogle(accountId);
    return false;
  }
  await refuseShared(person, accountId);
  const before = readLink(accountId);
  // The same account again goes on from where it stopped.
  writeLink(accountId, before?.stopped === "reconnect" && person.email && before.email === person.email
    ? { ...before, ...person, stopped: undefined }
    : linkTo(person));
  activity = null;
  changed();
  void syncNow();
  return true;
}

/** Makes a profile from a Google account and fills it from Drive. False if the person changed their mind. */
export async function createAccountWithGoogle(): Promise<boolean> {
  const id = crypto.randomUUID();
  try {
    const person = await connectGoogle(id);
    await refuseShared(person, id);
    await createAccount({ id, displayName: person.name || person.email.split("@")[0] || "Me" });
    writeLink(id, linkTo(person));
  } catch (error) {
    if (getCurrentAccountId() !== id) await forgetGoogle(id);
    if (error instanceof GoogleCancelledError) return false;
    throw error;
  }
  changed();
  void syncNow();
  return true;
}

/** Makes a new copy after the one in Drive was deleted. */
export async function makeNewCopy(): Promise<void> {
  const accountId = getCurrentAccountId();
  const link = readLink(accountId);
  if (link) writeLink(accountId, linkTo({ email: link.email, name: link.name }));
  await syncNow();
}

/** Stops syncing on this device. The profile and the copy in Drive both stay. */
export async function disconnectSync(): Promise<void> {
  const accountId = getCurrentAccountId();
  getAccountStorage(accountId).removeItem(GOOGLE_SYNC_KEY);
  activity = null;
  changed();
  await forgetGoogle(accountId);
}

/** Deletes the copy in Drive and disconnects. The profile on the device stays. */
export async function deleteSyncedCopy(): Promise<void> {
  const accountId = getCurrentAccountId();
  const link = readLink(accountId);
  if (!link) return;
  await running;
  await askRust("google_sync_delete", { profile: accountId, token: await googleToken(link.email) });
  if (getCurrentAccountId() === accountId) await disconnectSync();
}

/** Syncs soon after the start, every few minutes in use, and when the app is left or returned to. */
export function startGoogleSync(): () => void {
  let last = 0;
  const run = () => {
    try {
      if (!readLink(getCurrentAccountId())) return;
    } catch {
      return; // The profiles are damaged; the account page says so.
    }
    last = Date.now();
    void googleAvailable().then((available) => available ? syncNow() : undefined);
  };
  const start = window.setTimeout(run, START_AFTER_MS);
  const timer = window.setInterval(() => { if (!document.hidden) run(); }, EVERY_MS);
  const turned = () => { if (document.hidden || Date.now() - last > EVERY_MS) run(); };
  document.addEventListener("visibilitychange", turned);
  return () => {
    window.clearTimeout(start);
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", turned);
  };
}
