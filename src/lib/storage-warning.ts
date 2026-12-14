/**
 * Saves that fail because device storage is full used to be silent: the app
 * looked saved, and the change was gone after a restart. Stores report those
 * failures here and the app shows one notice.
 */
export const STORAGE_FULL_EVENT = "a3:storage-full";

export function isStorageFullError(error: unknown): boolean {
  if (!(error instanceof Error) && !(typeof DOMException !== "undefined" && error instanceof DOMException)) {
    return false;
  }
  const { name } = error as { name?: string };
  const code = (error as { code?: number }).code;
  return name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED" || code === 22 || code === 1014;
}

/** Call from a failed storage write; only a full device raises the notice. */
export function reportStorageWriteFailure(error: unknown): void {
  if (!isStorageFullError(error) || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(STORAGE_FULL_EVENT));
}
