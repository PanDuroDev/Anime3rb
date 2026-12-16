import { PROGRESS_STORAGE_KEY, type Progress } from "./api";
import { PROGRESS_STORAGE_VERSION, normalizeStoredProgress } from "./progress-store";
import { playbackIdentityKey, sameMediaIdentity } from "./media-identity";
import { applyBackupStorageTransaction } from "./backup-transaction.ts";
import {
  DEFAULT_PREFERENCES,
  PREFERENCES_SCHEMA_VERSION,
  PREFERENCES_STORAGE_KEY,
  type AppPreferences,
} from "./preferences";
import type { StoredTrackPreferences } from "./media-tracks";
import {
  PERSONAL_LIBRARY_STORAGE_KEY,
  PERSONAL_LIBRARY_VERSION,
  normalizePersonalLibraryRecord,
  mergePersonalLibraryRecords,
  type PersonalLibraryRecord,
} from "./personal-library";

/** The app's first name, kept so backups made under it can still be imported. */
export const BACKUP_FORMAT = "anime3rb-backup";
export const BACKUP_VERSION = 3;
/** Room for a full history: 2000 episodes with Arabic addresses take about 4 MB. */
export const BACKUP_MAX_BYTES = 8 * 1024 * 1024;

/** The user-owned data a backup carries. Nothing transient belongs here. */
export interface BackupData {
  preferences: AppPreferences;
  library: PersonalLibraryRecord[];
  progress: Progress[];
  trackPreferences: StoredTrackPreferences;
  volume: number;
}

export interface BackupFile extends BackupData {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  profile: { scope: "active-profile" | "legacy" };
}

export interface BackupRecordIssue {
  collection: "library" | "progress";
  index: number;
  reason: string;
}

export interface BackupImportReport {
  skippedLibrary: number;
  skippedProgress: number;
  issues: BackupRecordIssue[];
}

export interface ParsedBackupFile extends BackupFile {
  importReport: BackupImportReport;
}

export interface BackupStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type ImportPolicy = "merge" | "replace";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}


function sanitizePreferences(value: unknown): AppPreferences {
  if (!isRecord(value)) {
    throw new Error("The backup does not contain valid preferences.");
  }
  const theme = value.theme;
  const cinematicLight = typeof value.cinematicLight === "boolean"
    ? value.cinematicLight
    : DEFAULT_PREFERENCES.cinematicLight;
  return {
    cinematicLight,
    desktopHalo: typeof value.desktopHalo === "boolean"
      ? value.desktopHalo
      : cinematicLight,
    autoNext: typeof value.autoNext === "boolean"
      ? value.autoNext
      : DEFAULT_PREFERENCES.autoNext,
    theme: theme === "light" || theme === "dark" || theme === "system"
      ? theme
      : DEFAULT_PREFERENCES.theme,
    autoSkipOpening: typeof value.autoSkipOpening === "boolean"
      ? value.autoSkipOpening
      : DEFAULT_PREFERENCES.autoSkipOpening,
    autoSkipEnding: typeof value.autoSkipEnding === "boolean"
      ? value.autoSkipEnding
      : DEFAULT_PREFERENCES.autoSkipEnding,
    hideAdultContent: typeof value.hideAdultContent === "boolean"
      ? value.hideAdultContent
      : DEFAULT_PREFERENCES.hideAdultContent,
    // English is the only interface language; older backups may carry "ar".
    locale: DEFAULT_PREFERENCES.locale,
    sleepMode: typeof value.sleepMode === "boolean" ? value.sleepMode : DEFAULT_PREFERENCES.sleepMode,
    sleepStartVolume: typeof value.sleepStartVolume === "number" && Number.isFinite(value.sleepStartVolume) && value.sleepStartVolume >= 0 && value.sleepStartVolume <= 1
      ? value.sleepStartVolume : DEFAULT_PREFERENCES.sleepStartVolume,
    sleepEpisodeLimit: typeof value.sleepEpisodeLimit === "number" && Number.isSafeInteger(value.sleepEpisodeLimit) && value.sleepEpisodeLimit >= 1 && value.sleepEpisodeLimit <= 100
      ? value.sleepEpisodeLimit : DEFAULT_PREFERENCES.sleepEpisodeLimit,
  };
}

function sanitizeTrackPreferences(value: unknown): StoredTrackPreferences {
  if (!isRecord(value)) return {};
  const result: StoredTrackPreferences = {};
  for (const [providerId, stored] of Object.entries(value)) {
    if (!providerId || providerId.length > 128 || !isRecord(stored)) continue;
    const clean = (candidate: unknown): string | null =>
      candidate === null || (
        typeof candidate === "string" &&
        candidate.length > 0 &&
        candidate.length <= 512 &&
        !candidate.includes("\u0000")
      ) ? candidate as string | null : null;
    result[providerId] = {
      subtitle: clean(stored.subtitle),
      audio: clean(stored.audio),
    };
  }
  return result;
}

function sanitizeVolume(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : 1;
}

function sanitizeLibraryRecord(value: unknown): PersonalLibraryRecord {
  const normalized = normalizePersonalLibraryRecord(value, 0);
  if (!normalized) {
    throw new Error("The backup contains an invalid saved-title record.");
  }
  return normalized;
}

function sanitizeProgress(value: unknown): Progress {
  const normalized = normalizeStoredProgress(value);
  if (!normalized) {
    throw new Error("The backup contains an invalid watch-progress entry.");
  }
  return normalized;
}

export function createBackup(
  data: BackupData,
  now = Date.now(),
): BackupFile {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date(now).toISOString(),
    profile: { scope: "active-profile" },
    preferences: { ...data.preferences, theme: DEFAULT_PREFERENCES.theme, locale: DEFAULT_PREFERENCES.locale },
    library: data.library.map((record) => ({
      ...record,
      lists: [...record.lists],
      sources: record.sources.map((source) => ({ ...source })),
    })),
    progress: data.progress.map((entry) => ({ ...entry })),
    trackPreferences: sanitizeTrackPreferences(data.trackPreferences),
    volume: sanitizeVolume(data.volume),
  };
}

function sanitizeRecords<T>(
  values: unknown[],
  sanitize: (value: unknown) => T,
  collection: BackupRecordIssue["collection"],
  issues: BackupRecordIssue[],
): T[] {
  const records: T[] = [];
  values.forEach((value, index) => {
    try {
      records.push(sanitize(value));
    } catch (error) {
      issues.push({
        collection,
        index,
        reason: error instanceof Error ? error.message : "Invalid backup record.",
      });
    }
  });
  return records;
}

/** Validate the envelope, normalize v1 identities and skip corrupt rows. */
export function parseBackup(text: string): ParsedBackupFile {
  if (new TextEncoder().encode(text).length > BACKUP_MAX_BYTES) {
    throw new Error("That backup is too large to be a Kurogane backup.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("That file is not a valid Kurogane backup.");
  }

  if (!isRecord(parsed) || parsed.format !== BACKUP_FORMAT) {
    throw new Error("That file is not a Kurogane backup.");
  }
  if (typeof parsed.version !== "number" || !Number.isInteger(parsed.version) || parsed.version < 1) {
    throw new Error("That backup has an invalid version.");
  }
  if (parsed.version > BACKUP_VERSION) {
    throw new Error("That backup was created by a newer Kurogane version.");
  }
  if (parsed.version >= 3 &&
      (!isRecord(parsed.profile) || parsed.profile.scope !== "active-profile")) {
    throw new Error("That backup has an invalid profile scope.");
  }
  if (!Array.isArray(parsed.library) || !Array.isArray(parsed.progress)) {
    throw new Error("That backup is missing saved titles or watch progress.");
  }

  const issues: BackupRecordIssue[] = [];
  const library = sanitizeRecords(parsed.library, sanitizeLibraryRecord, "library", issues);
  const progress = sanitizeRecords(parsed.progress, sanitizeProgress, "progress", issues);

  return {
    format: BACKUP_FORMAT,
    version: parsed.version,
    exportedAt: typeof parsed.exportedAt === "string" ? parsed.exportedAt : "",
    profile: parsed.version >= 3 && isRecord(parsed.profile) && parsed.profile.scope === "active-profile"
      ? { scope: "active-profile" }
      : { scope: "legacy" },
    preferences: sanitizePreferences(parsed.preferences),
    library,
    progress,
    trackPreferences: parsed.version >= 3
      ? sanitizeTrackPreferences(parsed.trackPreferences)
      : {},
    volume: parsed.version >= 3 ? sanitizeVolume(parsed.volume) : 1,
    importReport: {
      skippedLibrary: issues.filter((issue) => issue.collection === "library").length,
      skippedProgress: issues.filter((issue) => issue.collection === "progress").length,
      issues,
    },
  };
}


/**
 * Deterministic merge across provider-aware work and playback identities.
 * Titles are never used as an identity. Cross-provider matches require the
 * trusted canonical IDs already established by the provider contract.
 */
function stableLibraryRecordKey(record: PersonalLibraryRecord): string {
  return JSON.stringify([
    record.providerId, record.mediaId, record.canonicalWorkId ?? "", record.url,
    record.name, record.image, [...record.lists].sort(),
    [...record.sources]
      .map((source) => [source.providerId, source.mediaId, source.url, source.canonicalWorkId ?? ""])
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    record.addedAt, record.updatedAt,
  ]);
}

function mergeLibraryRecords(a: PersonalLibraryRecord, b: PersonalLibraryRecord): PersonalLibraryRecord {
  const ordered = [a, b].sort((left, right) =>
    left.updatedAt - right.updatedAt ||
    stableLibraryRecordKey(left).localeCompare(stableLibraryRecordKey(right))
  );
  const result = mergePersonalLibraryRecords(ordered[0], ordered[1]);
  return {
    ...result,
    lists: [...result.lists].sort(),
    sources: [...result.sources].sort((left, right) =>
      left.providerId.localeCompare(right.providerId) ||
      left.mediaId.localeCompare(right.mediaId) ||
      left.url.localeCompare(right.url)
    ),
  };
}

function stableProgressEntryKey(entry: Progress): string {
  return JSON.stringify([
    entry.providerId, entry.mediaId, entry.canonicalWorkId ?? "",
    entry.playbackItemId ?? "", entry.canonicalPlaybackItemId ?? "",
    entry.url, entry.name, entry.anime, entry.image, entry.time,
    entry.duration, entry.at, entry.manualWatched ?? null,
  ]);
}

function mergeProgressEntries(a: Progress, b: Progress): Progress {
  const bWins = b.time > a.time ||
    (b.time === a.time && b.at > a.at) ||
    (b.time === a.time && b.at === a.at &&
      stableProgressEntryKey(b).localeCompare(stableProgressEntryKey(a)) > 0);
  const selected = bWins ? b : a;
  return { ...selected, time: Math.max(a.time, b.time), at: Math.max(a.at, b.at) };
}

export function mergeBackups(current: BackupData, incoming: BackupData & { profile?: BackupFile["profile"] }): BackupData {
  const library: PersonalLibraryRecord[] = [];
  for (const record of [...current.library, ...incoming.library]) {
    const index = library.findIndex((candidate) => sameMediaIdentity(candidate, record));
    if (index < 0) {
      library.push({
        ...record,
        lists: [...record.lists].sort(),
        sources: [...record.sources].sort((left, right) =>
          left.providerId.localeCompare(right.providerId) ||
          left.mediaId.localeCompare(right.mediaId) ||
          left.url.localeCompare(right.url)
        ),
      });
    } else {
      library[index] = mergeLibraryRecords(library[index], record);
    }
  }

  const progress: Progress[] = [];
  for (const entry of [...current.progress, ...incoming.progress]) {
    const identity = playbackIdentityKey(entry, entry.url);
    const index = progress.findIndex((candidate) =>
      playbackIdentityKey(candidate, candidate.url) === identity
    );
    if (index < 0) progress.push({ ...entry });
    else progress[index] = mergeProgressEntries(progress[index], entry);
  }

  return {
    // Merge adds the backup's library and history; it keeps this profile's
    // settings (an older backup used to switch off Hide adult content, Auto
    // Skip and the rest). Settings the profile lacks come from the backup.
    preferences: { ...incoming.preferences, ...current.preferences },
    library: library.sort((a, b) =>
      b.updatedAt - a.updatedAt || stableLibraryRecordKey(a).localeCompare(stableLibraryRecordKey(b))
    ),
    progress: progress.sort((a, b) =>
      b.at - a.at ||
      playbackIdentityKey(a, a.url).localeCompare(playbackIdentityKey(b, b.url)) ||
      stableProgressEntryKey(a).localeCompare(stableProgressEntryKey(b))
    ),
    trackPreferences: incoming.profile?.scope === "legacy"
      ? sanitizeTrackPreferences(current.trackPreferences)
      : sanitizeTrackPreferences(incoming.trackPreferences),
    volume: incoming.profile?.scope === "legacy"
      ? sanitizeVolume(current.volume)
      : sanitizeVolume(incoming.volume),
  };
}

/** Prepare an import without discarding profile dimensions absent from older backups. */
export function prepareBackupImport(
  current: BackupData,
  incoming: ParsedBackupFile,
  policy: ImportPolicy,
): BackupData {
  if (policy === "merge") return mergeBackups(current, incoming);
  if (incoming.profile.scope === "legacy") {
    return {
      ...incoming,
      trackPreferences: sanitizeTrackPreferences(current.trackPreferences),
      volume: sanitizeVolume(current.volume),
    };
  }
  return incoming;
}

/** Store all backup sections under one recoverable journaled commit. */
export function applyBackup(data: BackupData, storage: BackupStorage): void {
  const writes: Array<[string, string]> = [
    [
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({ schemaVersion: PREFERENCES_SCHEMA_VERSION, preferences: data.preferences }),
    ],
    [
      PERSONAL_LIBRARY_STORAGE_KEY,
      JSON.stringify({ version: PERSONAL_LIBRARY_VERSION, records: data.library }),
    ],
    [PROGRESS_STORAGE_KEY, JSON.stringify({ version: PROGRESS_STORAGE_VERSION, records: data.progress })],
    ["a3:track-preferences", JSON.stringify(sanitizeTrackPreferences(data.trackPreferences))],
    ["a3:volume", String(sanitizeVolume(data.volume))],
  ];
  applyBackupStorageTransaction(writes, storage);
}

export function summarizeBackup(data: BackupData) {
  return {
    favorites: data.library.filter((record) => record.lists.includes("favorites")).length,
    watchlist: data.library.filter((record) => record.lists.includes("watchlist")).length,
    progress: data.progress.length,
  };
}
