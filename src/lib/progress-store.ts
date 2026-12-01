export type UrlKeyedProgress = { url: string };

/**
 * Insert or update one episode's progress without evicting other episode records.
 * A URL is the stable identity of an episode within the saved playback history.
 */
export function upsertProgress<T extends UrlKeyedProgress>(
  entries: readonly T[],
  entry: T
): T[] {
  const existing = entries.find((candidate) => candidate.url === entry.url);
  const updated = existing ? { ...existing, ...entry } : entry;
  return [updated, ...entries.filter((candidate) => candidate.url !== entry.url)];
}
