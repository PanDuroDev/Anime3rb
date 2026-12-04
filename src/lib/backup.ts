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
import {
  PERSONAL_LIBRARY_STORAGE_KEY,
  PERSONAL_LIBRARY_VERSION,
  normalizePersonalLibraryRecord,
  mergePersonalLibraryRecords,
  type PersonalLibraryRecord,
} from "./personal-library";

export const BACKUP_FORMAT = "anime3rb-backup";
export const BACKUP_VERSION = 2;
export const BACKUP_MAX_BYTES = 2 * 1024 * 1024;

/** The user-owned data a backup carries. Nothing transient belongs here. */
export interface BackupData {
  preferences: AppPreferences;
  library: PersonalLibraryRecord[];
  progress: Progress[];
}

export interface BackupFile extends BackupData {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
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
    locale: value.locale === "ar" || value.locale === "en"
      ? value.locale
      : DEFAULT_PREFERENCES.locale,
  };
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
    preferences: { ...data.preferences },
    library: data.library.map((record) => ({
      ...record,
      lists: [...record.lists],
      sources: record.sources.map((source) => ({ ...source })),
    })),
    progress: data.progress.map((entry) => ({ ...entry })),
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
    throw new Error("That backup is too large to be an Anime3rb backup.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("That file is not a valid Anime3rb backup.");
  }

  if (!isRecord(parsed) || parsed.format !== BACKUP_FORMAT) {
    throw new Error("That file is not an Anime3rb backup.");
  }
  if (typeof parsed.version !== "number" || !Number.isInteger(parsed.version) || parsed.version < 1) {
    throw new Error("That backup has an invalid version.");
  }
  if (parsed.version > BACKUP_VERSION) {
    throw new Error("That backup was created by a newer Anime3rb version.");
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
    preferences: sanitizePreferences(parsed.preferences),
    library,
    progress,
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

export function mergeBackups(current: BackupData, incoming: BackupData): BackupData {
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
    preferences: { ...incoming.preferences },
    library: library.sort((a, b) =>
      b.updatedAt - a.updatedAt || stableLibraryRecordKey(a).localeCompare(stableLibraryRecordKey(b))
    ),
    progress: progress.sort((a, b) =>
      b.at - a.at ||
      playbackIdentityKey(a, a.url).localeCompare(playbackIdentityKey(b, b.url)) ||
      stableProgressEntryKey(a).localeCompare(stableProgressEntryKey(b))
    ),
  };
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
