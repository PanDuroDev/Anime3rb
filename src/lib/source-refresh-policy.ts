export type SourceFailureKind = "network" | "other";

/** Whether a media failure is consistent with an expired URL or network/CDN failure. */
export function isRetryableMediaFailure(
  code: number | null | undefined,
  message: string | null | undefined
): boolean {
  if (code === 2) return true; // MEDIA_ERR_NETWORK
  return typeof message === "string" &&
    /\\b(?:HTTP(?:\\s+status(?:\\s+code)?)?|status(?:\\s+code)?|response)\\s*[:=]?\\s*(?:401|403|404|408|410|425|429|5\\d{2})\\b/i.test(message);
}

/** Refresh only after every automatic fallback source failed for a network reason. */
export function shouldRefreshSources(
  sourceOrder: readonly number[],
  failures: ReadonlyMap<number, SourceFailureKind>,
  refreshAttempted: boolean,
  manuallySelected: boolean
): boolean {
  return sourceOrder.length > 0 &&
    !refreshAttempted &&
    !manuallySelected &&
    sourceOrder.every((index) => failures.get(index) === "network");
}

/** A refresh is useful only when it provides at least one URL not in the old list. */
export function hasFreshSourceUrls(
  previousSources: readonly { src: string }[],
  nextSources: readonly { src: string }[]
): boolean {
  const previous = new Set(previousSources.map(({ src }) => src).filter(Boolean));
  return nextSources.some(({ src }) => Boolean(src) && !previous.has(src));
}
