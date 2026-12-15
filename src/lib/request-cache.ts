type RequestCacheEntry = {
  value: unknown;
  expiresAt: number;
  staleUntil: number;
};

const requestCache = new Map<string, RequestCacheEntry>();
const requestInflight = new Map<string, Promise<unknown>>();
const STALE_IF_ERROR_TTL = 60 * 60 * 1000;
const ERROR_RETRY_DELAY = 30 * 1000;
const MAX_CACHE_ENTRIES = 120;

/**
 * Cache successful reads, share concurrent requests with the same key, and
 * serve a bounded stale value when a refresh fails. The short retry delay
 * prevents a broken provider from being hammered on every render.
 */
export function cachedRequest<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const cached = requestCache.get(key);

  if (cached && cached.expiresAt > now) {
    return Promise.resolve(cached.value as T);
  }

  const stale = cached && cached.staleUntil > now ? cached : undefined;
  if (cached && !stale) requestCache.delete(key);

  const pending = requestInflight.get(key);
  if (pending) return pending as Promise<T>;

  const request = load()
    .then((value) => {
      // Refreshing a key replaces its entry, so it never pushes another one out.
      if (!requestCache.has(key) && requestCache.size >= MAX_CACHE_ENTRIES) {
        const expiredKey = [...requestCache].find(([, entry]) => entry.staleUntil <= Date.now())?.[0];
        const oldestKey = requestCache.keys().next().value;
        if (expiredKey) requestCache.delete(expiredKey);
        else if (oldestKey) requestCache.delete(oldestKey);
      }

      const storedAt = Date.now();
      // Re-inserted, so the oldest entry is the least recently stored one.
      requestCache.delete(key);
      requestCache.set(key, {
        value,
        expiresAt: storedAt + ttl,
        staleUntil: storedAt + ttl + STALE_IF_ERROR_TTL,
      });
      return value;
    })
    .catch((error: unknown) => {
      if (stale && stale.staleUntil > Date.now()) {
        requestCache.set(key, {
          ...stale,
          expiresAt: Math.min(Date.now() + ERROR_RETRY_DELAY, stale.staleUntil),
        });
        return stale.value as T;
      }
      throw error;
    })
    .finally(() => requestInflight.delete(key));

  requestInflight.set(key, request);
  return request;
}
