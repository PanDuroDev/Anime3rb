const STORAGE_KEY = "anime3rb.provider";
const listeners = new Set<() => void>();

export const DEFAULT_PROVIDER_ID = "anime3rb";

export function getSelectedProvider(): string {
  try {
    return localStorage.getItem(STORAGE_KEY)?.trim() || DEFAULT_PROVIDER_ID;
  } catch {
    return DEFAULT_PROVIDER_ID;
  }
}

export function setSelectedProvider(providerId: string) {
  const value = providerId.trim() || DEFAULT_PROVIDER_ID;
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // Storage can be unavailable; the in-memory default still applies.
  }
  for (const listener of listeners) listener();
}

export function subscribeProvider(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resolveProvider(provider?: string): string {
  return provider?.trim() || getSelectedProvider();
}

const SEARCH_EXCLUDED_KEY = "anime3rb.search.excluded-providers";

/** Providers switched off for search in Settings. Unknown ids are harmless. */
export function getExcludedSearchProviders(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SEARCH_EXCLUDED_KEY) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string" && id.trim() !== "")
      : [];
  } catch {
    return [];
  }
}

/** Whether one provider is enabled for search, independent of the all-off fallback. */
export function isSearchProviderEnabled(
  providerId: string,
  excluded: readonly string[] = getExcludedSearchProviders(),
): boolean {
  return !excluded.includes(providerId);
}

/** The stored list as text: a stable snapshot for `useSyncExternalStore`. */
export function getExcludedSearchProvidersSnapshot(): string {
  try {
    return localStorage.getItem(SEARCH_EXCLUDED_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Stores the providers switched off for search. */
export function setExcludedSearchProviders(providerIds: readonly string[]) {
  const ids = [...new Set(providerIds.map((id) => id.trim()).filter(Boolean))].sort();
  try {
    localStorage.setItem(SEARCH_EXCLUDED_KEY, JSON.stringify(ids));
  } catch {
    // Storage can be unavailable; search keeps every provider.
  }
  for (const listener of listeners) listener();
}

/**
 * The switched-off list after switching `providerId` on or off for search,
 * starting from what search really uses ([`searchedProviders`]). Ids of
 * providers this build does not register stay as they were.
 */
export function withProviderSearched(
  entries: readonly { id: string }[],
  excluded: readonly string[],
  providerId: string,
  searched: boolean,
): string[] {
  const on = new Set(searchedProviders(entries, excluded).map((entry) => entry.id));
  if (searched) on.add(providerId);
  else on.delete(providerId);
  const known = new Set(entries.map((entry) => entry.id));
  return [
    ...excluded.filter((id) => !known.has(id)),
    ...entries.filter((entry) => !on.has(entry.id)).map((entry) => entry.id),
  ];
}

/**
 * The providers one search looks in: every registered provider not switched
 * off. Never empty while any provider is registered: switching every one off
 * would leave search with nowhere to look, so then all of them are searched.
 */
export function searchedProviders<T extends { id: string }>(
  entries: readonly T[],
  excluded: readonly string[] = getExcludedSearchProviders(),
): T[] {
  const off = new Set(excluded);
  const on = entries.filter((entry) => !off.has(entry.id));
  return on.length > 0 ? on : [...entries];
}
