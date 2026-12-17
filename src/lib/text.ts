/** What went wrong, in words: the error's own message, else `fallback`, else the thing itself. */
export function errorText(reason: unknown, fallback?: string): string {
  return reason instanceof Error ? reason.message : fallback ?? String(reason);
}

/** "1 song", "12 songs". Give `many` when the plural isn't the noun with an s. */
export function countOf(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}
