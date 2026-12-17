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
/** Has the next request for `key` ask again, keeping its answer in case that fails. */
export function expireRequest(key: string) {
  const cached = requestCache.get(key);
  if (cached) cached.expiresAt = 0;
}

/** The same for every request, when a page is refreshed. */
export function expireAllRequests() {
  for (const cached of requestCache.values()) cached.expiresAt = 0;
}

/** The answer held for `key`, fresh or not. */
export function heldRequest<T>(key: string): T | undefined {
  return requestCache.get(key)?.value as T | undefined;
}

/**
 * Puts in an answer kept from an earlier start, `age` old. While it is fresh
 * the next request for `key` is answered from here; an older one is left out,
 * so a failed refresh isn't hidden behind it.
 */
export function primeRequest(key: string, value: unknown, ttl: number, age: number) {
  if (age >= ttl || requestCache.has(key) || requestInflight.has(key)) return;
  store(key, value, ttl - age);
}

/** Resolves once the requests running right now have finished, well or badly. */
export async function runningRequests(): Promise<void> {
  await Promise.allSettled(requestInflight.values());
}

function store(key: string, value: unknown, freshFor: number) {
  // Refreshing a key replaces its entry, so it never pushes another one out.
  if (!requestCache.has(key) && requestCache.size >= MAX_CACHE_ENTRIES) {
    const expiredKey = [...requestCache].find(([, entry]) => entry.staleUntil <= Date.now())?.[0];
    const oldestKey = requestCache.keys().next().value;
    if (expiredKey) requestCache.delete(expiredKey);
    else if (oldestKey) requestCache.delete(oldestKey);
  }
  const expiresAt = Date.now() + freshFor;
  // Re-inserted, so the oldest entry is the least recently stored one.
  requestCache.delete(key);
  requestCache.set(key, { value, expiresAt, staleUntil: expiresAt + STALE_IF_ERROR_TTL });
}

/** `ttl` can depend on the answer, e.g. shorter for an incomplete one. */
export function cachedRequest<T>(key: string, ttl: number | ((value: T) => number), load: () => Promise<T>): Promise<T> {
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
      store(key, value, typeof ttl === "function" ? ttl(value) : ttl);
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
