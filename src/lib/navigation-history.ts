/**
 * Immutable, in-memory history for serializable application destinations.
 * Keep entries limited to route state; UI instances and runtime resources do
 * not belong in navigation history.
 */
export interface NavigationHistory<T> {
  readonly entries: readonly T[];
  readonly index: number;
}

export function createNavigationHistory<T>(initial: T): NavigationHistory<T> {
  return { entries: [initial], index: 0 };
}

export function currentNavigation<T>(history: NavigationHistory<T>): T {
  return history.entries[history.index];
}

export function canGoBack<T>(history: NavigationHistory<T>): boolean {
  return history.index > 0;
}

function sameDestination<T>(left: T, right: T): boolean {
  return Object.is(left, right) || JSON.stringify(left) === JSON.stringify(right);
}

/** Push a destination and discard any entries that were left behind by Back. */
export function pushNavigation<T>(
  history: NavigationHistory<T>,
  destination: T,
): NavigationHistory<T> {
  if (sameDestination(currentNavigation(history), destination)) return history;

  const entries = [
    ...history.entries.slice(0, history.index + 1),
    destination,
  ];
  return { entries, index: entries.length - 1 };
}

/** Replace the current entry for in-place state changes such as pagination. */
export function replaceNavigation<T>(
  history: NavigationHistory<T>,
  destination: T,
): NavigationHistory<T> {
  if (sameDestination(currentNavigation(history), destination)) return history;

  const entries = history.entries.slice();
  entries[history.index] = destination;
  return { entries, index: history.index };
}

/** Move to the previous entry without inventing a destination at the root. */
export function backNavigation<T>(
  history: NavigationHistory<T>,
): NavigationHistory<T> {
  return canGoBack(history)
    ? { entries: history.entries, index: history.index - 1 }
    : history;
}
