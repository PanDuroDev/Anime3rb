type SourceMetadata = {
  label?: unknown;
  res?: unknown;
  premium?: boolean;
};

type IndexedSource = {
  index: number;
  resolution: number | null;
};

export function parseSourceResolution(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }

  if (typeof value !== "string") return null;

  const match = /^\s*(\d+)\s*p?\s*$/i.exec(value);
  if (!match) return null;

  const resolution = Number(match[1]);
  return Number.isSafeInteger(resolution) && resolution > 0 ? resolution : null;
}

export function sourceQualityLabel(source: SourceMetadata): string {
  const label = typeof source.label === "string" ? source.label.trim() : "";
  if (label) return label;

  const resolution = parseSourceResolution(source.res);
  return resolution === null ? "Unknown quality" : String(resolution) + "p";
}

function compareResolution(direction: "ascending" | "descending") {
  return (left: IndexedSource, right: IndexedSource): number => {
    if (left.resolution === null) {
      return right.resolution === null ? left.index - right.index : 1;
    }
    if (right.resolution === null) return -1;

    const difference = direction === "descending"
      ? right.resolution - left.resolution
      : left.resolution - right.resolution;
    return difference || left.index - right.index;
  };
}

export function preferredSourceOrder(
  sources: readonly SourceMetadata[],
  isAndroid: boolean,
  excludePremium = false
): number[] {
  const entries = sources.map((item, index) => ({
    index,
    resolution: parseSourceResolution(item.res),
    premium: Boolean(item.premium),
    premiumLabel: typeof item.label === "string" && /\\bpremium\\b/i.test(item.label),
  }));

  const freeSources = entries.filter((item) => !item.premium);
  const candidates = excludePremium
    ? entries.filter((item) => !item.premium && !item.premiumLabel)
    : freeSources.length ? freeSources : entries;

  if (!isAndroid) {
    return candidates.slice().sort(compareResolution("descending")).map(({ index }) => index);
  }

  const atOrBelowAndroidLimit = candidates.filter(
    (item) => item.resolution !== null && item.resolution <= 720
  );
  if (atOrBelowAndroidLimit.length) {
    const unknown = candidates
      .filter((item) => item.resolution === null)
      .sort((left, right) => left.index - right.index);
    return [
      ...atOrBelowAndroidLimit.slice().sort(compareResolution("descending")),
      ...unknown,
    ].map(({ index }) => index);
  }

  // No known source fits the Android limit. Try the lowest known resolution first,
  // while keeping unknown metadata last instead of silently treating it as zero.
  return candidates.slice().sort(compareResolution("ascending")).map(({ index }) => index);
}
