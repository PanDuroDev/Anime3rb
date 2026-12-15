import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { loadProviderRegistry } from "./api";
import { providerDisplayName } from "./provider-definitions";
import {
  getExcludedSearchProviders,
  getExcludedSearchProvidersSnapshot,
  getSelectedProvider,
  searchedProviders,
  subscribeProvider,
} from "./provider-selection";
import type { ProviderEntry } from "./providers";
import type { SearchTarget } from "./unified-search";

/** The registered providers; `null` until the registry has been read. */
export function useRegisteredProviders(): ProviderEntry[] | null {
  const [entries, setEntries] = useState<ProviderEntry[] | null>(null);
  useEffect(() => {
    let current = true;
    loadProviderRegistry().then(
      (list) => { if (current) setEntries(list); },
      () => { if (current) setEntries([]); },
    );
    return () => { current = false; };
  }, []);
  return entries;
}

/**
 * Where a search looks: one provider when `only` names it, otherwise every
 * registered provider switched on for search in Settings. When the registry
 * cannot be read, search still works on the provider chosen in Settings.
 * `null` while the registry is loading.
 */
export function useSearchTargets(only?: string): SearchTarget[] | null {
  const entries = useRegisteredProviders();
  const excluded = useSyncExternalStore(
    subscribeProvider,
    getExcludedSearchProvidersSnapshot,
    getExcludedSearchProvidersSnapshot,
  );
  const selected = useSyncExternalStore(subscribeProvider, getSelectedProvider, getSelectedProvider);
  return useMemo(() => {
    if (entries === null) return null;
    const named = (id: string): SearchTarget => ({ id, name: providerDisplayName(id, entries) });
    if (only) return [named(only)];
    if (entries.length === 0) return [named(selected)];
    return searchedProviders(entries, getExcludedSearchProviders())
      .map((entry) => ({ id: entry.id, name: entry.name }));
    // `excluded` is the stored list behind getExcludedSearchProviders().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, excluded, only, selected]);
}
