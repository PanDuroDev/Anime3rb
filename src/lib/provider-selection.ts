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
