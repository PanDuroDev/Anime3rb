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

/**
 * A transient UI layer that should be dismissed before route history moves.
 * Higher priorities are dismissed first; the newest layer wins ties.
 */
type BackDismissalLayer = { id: number; priority: number; dismiss: () => void };

export interface BackDismissalStack {
  register(dismiss: () => void, priority?: number): () => void;
  dismissTopmost(): boolean;
}

export function createBackDismissalStack(): BackDismissalStack {
  const layers = new Map<number, BackDismissalLayer>();
  let nextId = 0;
  return {
    register(dismiss, priority = 0) {
      const id = ++nextId;
      layers.set(id, { id, priority, dismiss });
      return () => { layers.delete(id); };
    },
    dismissTopmost() {
      let topmost: BackDismissalLayer | undefined;
      for (const layer of layers.values()) {
        if (!topmost || layer.priority > topmost.priority ||
          (layer.priority === topmost.priority && layer.id > topmost.id)) {
          topmost = layer;
        }
      }
      if (!topmost) return false;
      // Remove before invoking user code so rapid Back presses cannot dismiss
      // the same React layer twice before its state update is committed.
      layers.delete(topmost.id);
      topmost.dismiss();
      return true;
    },
  };
}

export const BACK_DISMISSAL_PRIORITY = {
  playerContextMenu: 60,
  playerMenu: 50,
  playerFullscreen: 40,
  navigationMenu: 35,
  nowPlaying: 30,
  libraryMenu: 20,
  accountMenu: 10,
} as const;

const appBackDismissals = createBackDismissalStack();

export function registerBackDismissal(dismiss: () => void, priority: number): () => void {
  return appBackDismissals.register(dismiss, priority);
}

export function dismissTopmostBackDismissal(): boolean {
  return appBackDismissals.dismissTopmost();
}

/** Move to the previous entry without inventing a destination at the root. */
export function backNavigation<T>(
  history: NavigationHistory<T>,
): NavigationHistory<T> {
  return canGoBack(history)
    ? { entries: history.entries, index: history.index - 1 }
    : history;
}
