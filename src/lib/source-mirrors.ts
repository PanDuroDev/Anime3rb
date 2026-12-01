import type { Source } from "./api";

export type SourceMirrorOption = {
  /** The exact host (including a non-default port) supplied in the media URL. */
  host: string;
  /** First source entry for this host and resolution. */
  index: number;
  /** All same-quality entries returned for this host. */
  sourceIndices: number[];
};

function sourceHost(source: Source): string | null {
  try {
    const url = new URL(source.src);
    if (url.protocol !== "https:" || !url.hostname) return null;
    return url.host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Expose mirror choices only when the selected source's exact numeric resolution
 * is available from at least two distinct HTTPS hosts. Labels are intentionally
 * ignored: they describe quality, not server identity.
 */
export function sourceMirrorOptionsForSource(
  sources: readonly Source[],
  selectedIndex: number,
): SourceMirrorOption[] {
  const selected = sources[selectedIndex];
  if (
    !selected ||
    selected.premium ||
    selected.res === null ||
    !Number.isSafeInteger(selected.res) ||
    selected.res <= 0
  ) return [];

  const selectedHost = sourceHost(selected);
  if (!selectedHost) return [];

  const groups = new Map<string, number[]>();
  sources.forEach((source, index) => {
    if (source.premium || source.res !== selected.res) return;
    const host = sourceHost(source);
    if (!host) return;
    const indices = groups.get(host) ?? [];
    indices.push(index);
    groups.set(host, indices);
  });

  if (groups.size < 2 || !groups.has(selectedHost)) return [];

  return Array.from(groups, ([host, sourceIndices]) => ({
    host,
    index: sourceIndices[0],
    sourceIndices,
  }));
}

/** Prefer other hosts for the selected quality before the normal quality fallback order. */
export function mirrorFallbackIndexes(
  sources: readonly Source[],
  selectedIndex: number,
): number[] {
  const selected = sources[selectedIndex];
  if (!selected) return [];
  const selectedHost = sourceHost(selected);
  if (!selectedHost) return [];

  return sourceMirrorOptionsForSource(sources, selectedIndex)
    .filter((mirror) => mirror.host !== selectedHost)
    .flatMap((mirror) => mirror.sourceIndices);
}
