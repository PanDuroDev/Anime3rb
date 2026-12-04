/**
 * A single-key journal makes the legacy localStorage records appear as one
 * logical snapshot. Readers see the old snapshot until commit, then the new one.
 */
export const BACKUP_TRANSACTION_STORAGE_KEY = "a3:backup-transaction";
const TRANSACTION_FORMAT = "anime3rb-backup-transaction";

export interface BackupTransactionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

type StoredValues = Record<string, string | null>;
type NewValues = Record<string, string>;

interface BackupTransactionJournal {
  format: typeof TRANSACTION_FORMAT;
  version: 1;
  phase: "prepared" | "committed";
  before: StoredValues;
  after: NewValues;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJournal(raw: string | null): BackupTransactionJournal | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("Backup recovery data is corrupt; stored data was left untouched.");
  }
  if (
    !isRecord(value) ||
    value.format !== TRANSACTION_FORMAT ||
    value.version !== 1 ||
    (value.phase !== "prepared" && value.phase !== "committed") ||
    !isRecord(value.before) ||
    !isRecord(value.after)
  ) {
    throw new Error("Backup recovery data is invalid; stored data was left untouched.");
  }
  for (const [key, stored] of Object.entries(value.before)) {
    if ((typeof stored !== "string" && stored !== null) || key === BACKUP_TRANSACTION_STORAGE_KEY) {
      throw new Error("Backup recovery snapshot is invalid; stored data was left untouched.");
    }
  }
  for (const [key, stored] of Object.entries(value.after)) {
    if (typeof stored !== "string" || key === BACKUP_TRANSACTION_STORAGE_KEY) {
      throw new Error("Backup recovery payload is invalid; stored data was left untouched.");
    }
  }
  return value as unknown as BackupTransactionJournal;
}

/** Read a key from the same logical snapshot while a multi-key import is pending. */
export function readBackupConsistentValue(
  storage: Pick<BackupTransactionStorage, "getItem">,
  key: string,
): string | null {
  const journal = parseJournal(storage.getItem(BACKUP_TRANSACTION_STORAGE_KEY));
  if (!journal) return storage.getItem(key);
  const snapshot = journal.phase === "prepared" ? journal.before : journal.after;
  return Object.prototype.hasOwnProperty.call(snapshot, key)
    ? snapshot[key]
    : storage.getItem(key);
}

function writeAndVerify(storage: BackupTransactionStorage, key: string, value: string | null): void {
  if (value === null) storage.removeItem(key);
  else storage.setItem(key, value);
  if (storage.getItem(key) !== value) throw new Error("Storage did not retain the expected backup value.");
}

function restoreSnapshot(storage: BackupTransactionStorage, snapshot: StoredValues): void {
  for (const [key, value] of Object.entries(snapshot)) writeAndVerify(storage, key, value);
}

function recoverInterruptedTransaction(storage: BackupTransactionStorage): void {
  const journal = parseJournal(storage.getItem(BACKUP_TRANSACTION_STORAGE_KEY));
  if (!journal) return;
  try {
    const snapshot = journal.phase === "prepared" ? journal.before : journal.after;
    for (const [key, value] of Object.entries(snapshot)) writeAndVerify(storage, key, value);
    storage.removeItem(BACKUP_TRANSACTION_STORAGE_KEY);
  } catch {
    throw new Error(
      "An earlier backup import needs recovery. The application continues to expose its last consistent data snapshot.",
    );
  }
}

/**
 * Writes all data before switching one journal marker. If interrupted, integrated
 * readers consistently expose either the complete previous or complete new state.
 */
export function applyBackupStorageTransaction(
  writes: ReadonlyArray<readonly [string, string]>,
  storage: BackupTransactionStorage,
): void {
  if (writes.length === 0) return;
  const after: NewValues = {};
  for (const [key, value] of writes) {
    if (key === BACKUP_TRANSACTION_STORAGE_KEY || Object.prototype.hasOwnProperty.call(after, key)) {
      throw new Error("Backup transaction contains a duplicate or reserved storage key.");
    }
    after[key] = value;
  }

  recoverInterruptedTransaction(storage);
  const before: StoredValues = {};
  for (const key of Object.keys(after)) before[key] = storage.getItem(key);

  const prepared: BackupTransactionJournal = {
    format: TRANSACTION_FORMAT,
    version: 1,
    phase: "prepared",
    before,
    after,
  };
  storage.setItem(BACKUP_TRANSACTION_STORAGE_KEY, JSON.stringify(prepared));

  try {
    for (const [key, value] of Object.entries(after)) writeAndVerify(storage, key, value);
    storage.setItem(
      BACKUP_TRANSACTION_STORAGE_KEY,
      JSON.stringify({ ...prepared, phase: "committed" } satisfies BackupTransactionJournal),
    );
  } catch (error) {
    try {
      restoreSnapshot(storage, before);
      storage.removeItem(BACKUP_TRANSACTION_STORAGE_KEY);
    } catch {
      // Keep the prepared journal so readers continue to expose the old snapshot.
      throw new Error(
        "Backup import failed and rollback could not be completed. Previous data remains available through recovery.",
      );
    }
    throw error;
  }

  // All new values are already durable. A failed cleanup is safe and retried later.
  try {
    storage.removeItem(BACKUP_TRANSACTION_STORAGE_KEY);
  } catch {
    // A committed journal continues to expose the complete new snapshot.
  }
}
