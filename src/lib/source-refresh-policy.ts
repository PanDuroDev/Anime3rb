export type SourceFailureKind = "network" | "other";

/** Whether a media failure is consistent with an expired URL or network/CDN failure. */
export function isRetryableMediaFailure(
  code: number | null | undefined,
  message: string | null | undefined
): boolean {
  if (code === 2) return true; // MEDIA_ERR_NETWORK
  return typeof message === "string" &&
    /\b(?:HTTP(?:\s+status(?:\s+code)?)?|status(?:\s+code)?|response)\s*[:=]?\s*(?:401|403|404|408|410|425|429|5\d{2})\b/i.test(message);
}

/** Refresh only after every automatic fallback source failed for a network reason. */
export function shouldRefreshSources(
  sourceOrder: readonly number[],
  failedSources: ReadonlySet<number>,
  failures: ReadonlyMap<number, SourceFailureKind>,
  refreshAttempted: boolean,
  manuallySelected = false
): boolean {
  return sourceOrder.length > 0 &&
    !refreshAttempted &&
    !manuallySelected &&
    sourceOrder.every((index) => failedSources.has(index) && failures.get(index) === "network");
}

/** A refresh is useful only when it provides at least one URL not in the old list. */
export function hasFreshSourceUrls(
  previousSources: readonly { src: string }[],
  nextSources: readonly { src: string }[]
): boolean {
  const previous = new Set(previousSources.map(({ src }) => src).filter(Boolean));
  return nextSources.some(({ src }) => Boolean(src) && !previous.has(src));
}

export type SourceDescriptor = {
  label?: string;
  res?: string | number | null;
  premium?: boolean;
  src?: string;
  providerId?: string;
  serverId?: string;
};

function normalizedResolution(value: SourceDescriptor["res"]): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0 ? value : null;
  if (typeof value !== "string") return null;
  const match = /^\s*(\d+)\s*p?\s*$/i.exec(value);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function sameQuality(left: SourceDescriptor, right: SourceDescriptor): boolean {
  if (Boolean(left.premium) !== Boolean(right.premium)) return false;
  const leftResolution = normalizedResolution(left.res);
  const rightResolution = normalizedResolution(right.res);
  if (leftResolution !== null && rightResolution !== null) {
    return leftResolution === rightResolution;
  }
  const leftLabel = typeof left.label === "string" ? left.label.trim().toLowerCase() : "";
  const rightLabel = typeof right.label === "string" ? right.label.trim().toLowerCase() : "";
  return Boolean(leftLabel) && leftLabel === rightLabel;
}

function sourceHost(source: SourceDescriptor): string | null {
  if (typeof source.src !== "string") return null;
  try {
    const url = new URL(source.src);
    if (url.protocol !== "https:" || !url.hostname) return null;
    return url.host.toLowerCase();
  } catch {
    return null;
  }
}

function explicitServerIdentity(source: SourceDescriptor): string | null {
  const serverId = typeof source.serverId === "string" ? source.serverId.trim().toLowerCase() : "";
  if (!serverId) return null;
  const providerId = typeof source.providerId === "string" && source.providerId.trim()
    ? source.providerId.trim().toLowerCase()
    : "anime3rb";
  return `${providerId}::${serverId}`;
}

function sameSource(left: SourceDescriptor, right: SourceDescriptor): boolean {
  if (!sameQuality(left, right)) return false;
  const leftIdentity = explicitServerIdentity(left);
  const rightIdentity = explicitServerIdentity(right);
  if (leftIdentity && rightIdentity) return leftIdentity === rightIdentity;
  const leftHost = sourceHost(left);
  const rightHost = sourceHost(right);
  return !leftHost || !rightHost || leftHost === rightHost;
}

/** Keep quality and known mirror identity while remapping refreshed source indexes. */
export function preserveSourceOrder(
  previousSources: readonly SourceDescriptor[],
  previousOrder: readonly number[],
  nextSources: readonly SourceDescriptor[],
  fallbackOrder: readonly number[] = nextSources.map((_, index) => index)
): number[] {
  const used = new Set<number>();
  const result: number[] = [];
  const hasFreeSources = nextSources.some((source) => !source.premium);
  const allowedIndexes = new Set(
    fallbackOrder.filter((index) =>
      Number.isInteger(index) && index >= 0 && index < nextSources.length &&
      (!hasFreeSources || !nextSources[index].premium)
    )
  );
  for (const previousIndex of previousOrder) {
    const previous = previousSources[previousIndex];
    if (!previous) continue;
    const nextIndex = nextSources.findIndex((candidate, index) =>
      allowedIndexes.has(index) &&
      !used.has(index) &&
      sameSource(previous, candidate)
    );
    if (nextIndex >= 0) {
      used.add(nextIndex);
      result.push(nextIndex);
    }
  }
  for (const index of fallbackOrder) {
    if (!allowedIndexes.has(index) || used.has(index)) continue;
    used.add(index);
    result.push(index);
  }
  return result;
}

/** Keep a later network diagnosis even if the same source was first reported as another error. */
export function recordSourceFailure(
  failures: ReadonlyMap<number, SourceFailureKind>,
  sourceIndex: number,
  failureKind: SourceFailureKind
): Map<number, SourceFailureKind> {
  const next = new Map(failures);
  if (next.get(sourceIndex) !== "network" || failureKind === "network") {
    next.set(sourceIndex, failureKind);
  }
  return next;
}
