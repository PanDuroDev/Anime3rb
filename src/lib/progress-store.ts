export type UrlKeyedProgress = { url: string };

/**
 * Insert or update one episode's progress without evicting other episode records.
 * A URL is the stable identity of an episode within the saved playback history.
 */
export function upsertProgress<T extends UrlKeyedProgress>(
  entries: readonly T[],
  entry: T
): T[] {
  return [entry, ...entries.filter((existing) => existing.url !== entry.url)];
}
