import { useSyncExternalStore } from "react";

/**
 * The page is built again when the profile changes, so a code made together
 * with that change waits here, in memory only, until it is saved.
 * "working" is the moment between the two.
 */
export type RecoveryStep =
  | "working"
  | { accountId: string; code: string; /** The page to open afterwards, if not this one. */ next?: "home" | "account" }
  | null;

let step: RecoveryStep = null;
const listeners = new Set<() => void>();

export function setRecoveryStep(next: RecoveryStep): void {
  step = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const useRecoveryStep = () => useSyncExternalStore(subscribe, () => step);
