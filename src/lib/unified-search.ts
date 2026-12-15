/**
 * One search across several providers. Every provider is asked at once and
 * answers on its own: each has its own timeout, a failure or timeout is that
 * provider's status only, and results are published as soon as any provider
 * answers. Nothing here knows a provider by name.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { search as searchProvider, type Card } from "./api";
import { cleanSearchText } from "./search-text";
import { groupSearchResults, type SearchGroup } from "./search-grouping";

/** A provider's search on the results page may take this long. */
export const SEARCH_TIMEOUT_MS = 20_000;
/** Suggestions under the field give up sooner. */
export const SUGGESTION_TIMEOUT_MS = 8_000;

export type ProviderSearchState =
  | { status: "loading" }
  | { status: "success"; cards: Card[] }
  | { status: "error"; message: string }
  | { status: "timeout" };

export type ProviderSearch = {
  providerId: string;
  name: string;
  state: ProviderSearchState;
};

export type SearchTarget = { id: string; name: string };

export type SearchFunction = (query: string, providerId: string) => Promise<Card[]>;

class SearchTimeout extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SearchTimeout()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return "Search failed";
}

/**
 * Searches one provider and never rejects: the outcome is the provider's
 * state. A late answer after the timeout is still cached by `search`, so a
 * retry gets it at once.
 */
export async function searchOneProvider(
  query: string,
  providerId: string,
  timeoutMs: number,
  run: SearchFunction = searchProvider,
): Promise<ProviderSearchState> {
  try {
    const cards = await withTimeout(Promise.resolve().then(() => run(query, providerId)), timeoutMs);
    return { status: "success", cards: Array.isArray(cards) ? cards : [] };
  } catch (error) {
    if (error instanceof SearchTimeout) return { status: "timeout" };
    return { status: "error", message: errorMessage(error) };
  }
}

export type UnifiedSearch = {
  providers: ProviderSearch[];
  groups: SearchGroup[];
  /** Every provider has answered, failed or timed out. */
  done: boolean;
  /** Providers that failed or timed out. */
  failed: ProviderSearch[];
  /** Searches the failed providers (or one of them) again. */
  retry: (providerId?: string) => void;
};

type Run = { key: string; states: Record<string, ProviderSearchState> };

/**
 * Searches `targets` for `query` and keeps the merged result current while
 * providers answer. `enabled: false` (or an empty query) searches nothing.
 */
export function useUnifiedSearch(
  query: string,
  targets: readonly SearchTarget[] | null,
  {
    enabled = true,
    timeoutMs = SEARCH_TIMEOUT_MS,
    preferredProvider,
    run = searchProvider,
  }: {
    enabled?: boolean;
    timeoutMs?: number;
    preferredProvider?: string;
    run?: SearchFunction;
  } = {},
): UnifiedSearch {
  const text = cleanSearchText(query);
  const active = enabled && text.length > 0 && targets !== null && targets.length > 0;
  const ids = targets?.map((target) => target.id).join(",") ?? "";
  const key = `${ids}\u0000${text}`;
  const [result, setResult] = useState<Run>({ key: "", states: {} });
  const runRef = useRef(run);
  runRef.current = run;

  const start = useCallback((providerIds: readonly string[], runKey: string) => {
    setResult((previous) => {
      const states = previous.key === runKey ? { ...previous.states } : {};
      for (const id of providerIds) states[id] = { status: "loading" };
      return { key: runKey, states };
    });
    for (const id of providerIds) {
      void searchOneProvider(text, id, timeoutMs, runRef.current).then((state) => {
        // An answer for a query no longer on screen is dropped.
        setResult((previous) => previous.key === runKey
          ? { key: runKey, states: { ...previous.states, [id]: state } }
          : previous);
      });
    }
  }, [text, timeoutMs]);

  useEffect(() => {
    if (!active) return;
    start(ids.split(","), key);
    // `key` covers every target and query change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key]);

  const states = useMemo(() => (result.key === key ? result.states : {}), [result, key]);
  const providers: ProviderSearch[] = useMemo(() => (active && targets
    ? targets.map((target) => ({
      providerId: target.id,
      name: target.name,
      state: states[target.id] ?? { status: "loading" as const },
    }))
    : []), [active, targets, states]);

  const groups = useMemo(() => groupSearchResults(
    providers.flatMap((provider) => provider.state.status === "success"
      ? [{ providerId: provider.providerId, cards: provider.state.cards }]
      : []),
    { query: text, preferredProvider },
  ), [providers, text, preferredProvider]);

  const failed = providers.filter((provider) =>
    provider.state.status === "error" || provider.state.status === "timeout");
  const done = providers.every((provider) => provider.state.status !== "loading");

  const retry = useCallback((providerId?: string) => {
    const again = providerId ? [providerId] : failed.map((provider) => provider.providerId);
    if (again.length) start(again, key);
  }, [failed, key, start]);

  return { providers, groups, done, failed, retry };
}

/** A short, human line for a provider that did not answer. */
export function providerProblem(provider: ProviderSearch): string | null {
  if (provider.state.status === "timeout") return `${provider.name} took too long to answer.`;
  if (provider.state.status === "error") return `${provider.name} could not be searched.`;
  return null;
}
