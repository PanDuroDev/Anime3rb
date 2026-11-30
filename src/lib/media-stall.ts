export const MEDIA_STALL_TIMEOUT_MS = 30_000;
const MIN_BUFFER_ADVANCE_SECONDS = 0.05;

/** Return true only when the media element has buffered a meaningful amount of new time. */
export function hasBufferAdvanced(previousEnd: number, nextEnd: number): boolean {
  return (
    Number.isFinite(previousEnd) &&
    Number.isFinite(nextEnd) &&
    nextEnd > previousEnd + MIN_BUFFER_ADVANCE_SECONDS
  );
}
