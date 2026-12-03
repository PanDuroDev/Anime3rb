import { PROGRESS_STORAGE_KEY, type Progress } from "./api";
import {
  DEFAULT_PREFERENCES,
  PREFERENCES_SCHEMA_VERSION,
  PREFERENCES_STORAGE_KEY,
  type AppPreferences,
} from "./preferences";
import {
  PERSONAL_LIBRARY_STORAGE_KEY,
  PERSONAL_LIBRARY_VERSION,
  canonicalAnimeLibraryUrl,
  type PersonalLibraryList,
  type PersonalLibraryRecord,
} from "./personal-library";

export const BACKUP_FORMAT = "anime3rb-backup";
export const BACKUP_VERSION = 1;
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

/** A validated backup plus per-record diagnostics for the import UI. */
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

const isList = (value: unknown): value is PersonalLibraryList =>
  value === "favorites" || value === "watchlist";

const isTimestamp = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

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
    locale: value.locale === "ar" || value.locale === "en"
      ? value.locale
      : DEFAULT_PREFERENCES.locale,
  };
}

function sanitizeLibraryRecord(value: unknown): PersonalLibraryRecord {
  if (!isRecord(value)) {
    throw new Error("The backup contains an invalid saved-title record.");
  }
  const url = typeof value.url === "string" ? canonicalAnimeLibraryUrl(value.url) : null;
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const lists: PersonalLibraryList[] = [];
  if (Array.isArray(value.lists)) {
    for (const list of value.lists) {
      if (isList(list) && !lists.includes(list)) lists.push(list);
    }
  }

  if (!url || !name || lists.length === 0) {
    throw new Error("The backup contains an invalid saved-title record.");
  }

  const addedAt = isTimestamp(value.addedAt) ? value.addedAt : 0;
  return {
    url,
    name,
    image: typeof value.image === "string" ? value.image : "",
    lists,
    addedAt,
    updatedAt: isTimestamp(value.updatedAt) ? value.updatedAt : addedAt,
  };
}

function sanitizeProgress(value: unknown): Progress {
  if (!isRecord(value)) {
    throw new Error("The backup contains an invalid watch-progress entry.");
  }
  const invalid =
    typeof value.url !== "string" ||
    typeof value.name !== "string" ||
    typeof value.anime !== "string" ||
    typeof value.image !== "string" ||
    !isTimestamp(value.time) ||
    !isTimestamp(value.duration) ||
    !isTimestamp(value.at) ||
    (value.manualWatched !== undefined && typeof value.manualWatched !== "boolean");

  if (invalid) {
    throw new Error("The backup contains an invalid watch-progress entry.");
  }

  return {
    url: value.url as string,
    name: value.name as string,
    anime: value.anime as string,
    image: value.image as string,
    time: value.time as number,
    duration: value.duration as number,
    at: value.at as number,
    ...(typeof value.manualWatched === "boolean"
      ? { manualWatched: value.manualWatched }
      : {}),
  };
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
    library: data.library.map((record) => ({ ...record, lists: [...record.lists] })),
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

/** Validate the backup envelope and keep valid records when individual rows are corrupt. */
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

function stableLibraryRecordKey(record: PersonalLibraryRecord): string {
  return JSON.stringify([
    record.name,
    record.image,
    [...record.lists].sort(),
    record.addedAt,
    record.updatedAt,
  ]);
}

function mergeLibraryRecords(
  current: PersonalLibraryRecord,
  incoming: PersonalLibraryRecord,
): PersonalLibraryRecord {
  const latest = incoming.updatedAt > current.updatedAt
    ? incoming
    : incoming.updatedAt < current.updatedAt
      ? current
      : stableLibraryRecordKey(incoming).localeCompare(stableLibraryRecordKey(current)) > 0
        ? incoming
        : current;
  const image = latest.image ||
    [current.image, incoming.image].filter(Boolean).sort()[0] ||
    "";

  return {
    ...latest,
    url: current.url,
    image,
    lists: [...new Set([...current.lists, ...incoming.lists])].sort(),
    addedAt: Math.min(current.addedAt, incoming.addedAt),
    updatedAt: Math.max(current.updatedAt, incoming.updatedAt),
  };
}

function stableProgressEntryKey(entry: Progress): string {
  return JSON.stringify([
    entry.name,
    entry.anime,
    entry.image,
    entry.duration,
    entry.manualWatched ?? null,
  ]);
}

function shouldPreferProgress(incoming: Progress, current: Progress): boolean {
  if (incoming.time !== current.time) return incoming.time > current.time;
  if (incoming.at !== current.at) return incoming.at > current.at;
  return stableProgressEntryKey(incoming).localeCompare(stableProgressEntryKey(current)) > 0;
}

/**
 * Merge keeps every title from both sides and the furthest position for each
 * episode. Preferences are the only replace-on-import data, because there is no
 * sensible way to merge two appearances.
 */
export function mergeBackups(current: BackupData, incoming: BackupData): BackupData {
  const library = new Map<string, PersonalLibraryRecord>();
  for (const record of [...current.library, ...incoming.library]) {
    const existing = library.get(record.url);
    library.set(record.url, existing ? mergeLibraryRecords(existing, record) : { ...record, lists: [...record.lists] });
  }

  const progress = new Map<string, Progress>();
  for (const entry of [...current.progress, ...incoming.progress]) {
    const existing = progress.get(entry.url);
    progress.set(
      entry.url,
      !existing || shouldPreferProgress(entry, existing) ? { ...entry } : existing,
    );
  }

  return {
    preferences: { ...incoming.preferences },
    library: [...library.values()].sort(
      (left, right) => right.updatedAt - left.updatedAt || left.url.localeCompare(right.url),
    ),
    progress: [...progress.values()].sort(
      (left, right) => right.at - left.at || left.url.localeCompare(right.url),
    ),
  };
}

/** Write the whole backup or restore the previous bytes if any write fails. */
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
    [PROGRESS_STORAGE_KEY, JSON.stringify(data.progress)],
  ];
  const snapshot = writes.map(([key]) => [key, storage.getItem(key)] as const);

  try {
    for (const [key, value] of writes) storage.setItem(key, value);
  } catch (error) {
    let rollbackFailed = false;
    for (const [key, value] of snapshot) {
      try {
        if (value === null) storage.removeItem(key);
        else storage.setItem(key, value);
      } catch {
        // Verify the snapshot below: a failed write may have left this key untouched.
      }

      try {
        if (storage.getItem(key) !== value) rollbackFailed = true;
      } catch {
        rollbackFailed = true;
      }
    }

    if (rollbackFailed) {
      const originalMessage = error instanceof Error ? error.message : "Unknown storage error";
      throw new Error(
        originalMessage + ". Backup import rollback was incomplete; some previous data may need recovery.",
      );
    }
    throw error;
  }
}

export function summarizeBackup(data: BackupData) {
  return {
    favorites: data.library.filter((record) => record.lists.includes("favorites")).length,
    watchlist: data.library.filter((record) => record.lists.includes("watchlist")).length,
    progress: data.progress.length,
  };
}
