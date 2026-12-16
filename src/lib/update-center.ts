import { useSyncExternalStore } from "react";
import { findUpdate, isSignatureError, updateErrorText, type DownloadProgress, type PendingUpdate } from "./update";

/**
 * One updater for the whole app. The start-up panel and the window in Settings
 * show the same state, so a download started in one carries on in the other.
 */
export type UpdateState = {
  phase:
    | "idle"
    | "checking"
    | "current"
    | "check-failed"
    | "available"
    | "downloading"
    /** Downloaded and verified, waiting for the person to restart. */
    | "ready"
    | "installing"
    /** The file was handed to the system browser. */
    | "opened"
    /** The signature did not match; this update cannot be installed. */
    | "blocked";
  update: PendingUpdate | null;
  progress: DownloadProgress | null;
  /** What went wrong with the check or the installation, in plain words. */
  error: string;
  /** The panel was put away: for this version until tomorrow, or during a download until it ends. */
  dismissed: boolean;
  /** The window in Settings is open, so the panel steps aside. */
  windowOpen: boolean;
};

const RECHECK_MS = 6 * 60 * 60 * 1000;
/** After a failed background check, each next try waits longer. */
const RETRY_MS = [60_000, 5 * 60_000, 30 * 60_000];
const LATER_MS = 24 * 60 * 60 * 1000;
const LATER_KEY = "a3:device:update-later";

const IDLE: UpdateState = { phase: "idle", update: null, progress: null, error: "", dismissed: false, windowOpen: false };

let state = IDLE;
/** Update screens the person can see right now. */
let viewers = 0;
let checking: Promise<boolean> | null = null;
const listeners = new Set<() => void>();

function set(next: Partial<UpdateState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const getUpdateState = () => state;
export const useUpdateState = () => useSyncExternalStore(subscribe, getUpdateState);

/** Test only. */
export function resetUpdateCenter() {
  viewers = 0;
  checking = null;
  set(IDLE);
}

const engaged = () => ["downloading", "ready", "installing"].includes(state.phase);

function postponed(version: string): boolean {
  try {
    const saved = JSON.parse(localStorage.getItem(LATER_KEY) ?? "null") as { version?: string; at?: number } | null;
    const age = Date.now() - (saved?.at ?? 0);
    return saved?.version === version && age >= 0 && age < LATER_MS;
  } catch {
    return false;
  }
}

/**
 * Looks for a newer version. A quiet check (start-up, timer) says nothing when
 * it fails and leaves what is on screen alone. Resolves to whether it got an answer.
 */
export function checkForUpdate({ quiet = false } = {}): Promise<boolean> {
  // A download in progress, or one waiting for a restart, is never thrown away.
  if (engaged()) return Promise.resolve(true);
  if (!quiet) set({ phase: "checking", error: "", progress: null });
  // A check that is already running answers both callers.
  const run = (checking ??= findUpdate().then(
    (update) => {
      if (engaged()) return true;
      const same = update !== null && update.version === state.update?.version;
      // Keep an error, a block or an opened download of the same version on screen.
      if (same && state.phase !== "checking") return true;
      set({
        phase: update ? "available" : "current",
        update,
        progress: null,
        error: "",
        dismissed: update ? (same && state.dismissed) || postponed(update.version) : false,
      });
      return true;
    },
    (cause: unknown) => {
      // Also when a quiet check was running first and the person then asked.
      if (state.phase === "checking") set({ phase: "check-failed", update: null, error: updateErrorText(cause) });
      return false;
    },
  ).finally(() => { checking = null; }));
  return run;
}

/** Downloads the update; installs it at once only if the person is still looking at it. */
export async function startUpdate() {
  const { update } = state;
  if (!update || engaged() || state.phase === "blocked") return;
  if (!update.download) {
    set({ error: "" });
    try {
      await update.install();
      set({ phase: "opened" });
    } catch (cause) {
      set({ phase: "available", error: updateErrorText(cause) });
    }
    return;
  }
  set({ phase: "downloading", progress: null, error: "" });
  try {
    await update.download((progress) => {
      if (state.phase === "downloading") set({ progress });
    });
  } catch (cause) {
    const blocked = isSignatureError(cause instanceof Error ? cause.message : String(cause));
    set({ phase: blocked ? "blocked" : "available", progress: null, error: updateErrorText(cause), dismissed: false });
    return;
  }
  // Installing closes the app, which must not cut off a video.
  if (viewers > 0) await installUpdate();
  else set({ phase: "ready", progress: null, dismissed: false });
}

/** Installs the downloaded update and restarts the app. */
export async function installUpdate() {
  const { update } = state;
  if (!update || !["downloading", "ready"].includes(state.phase)) return;
  set({ phase: "installing", progress: null, error: "" });
  try {
    await update.install();
  } catch (cause) {
    const blocked = isSignatureError(cause instanceof Error ? cause.message : String(cause));
    set({ phase: blocked ? "blocked" : "ready", error: updateErrorText(cause), dismissed: false });
  }
}

/** Puts the panel away. An offered version comes back after a day, not at every start. */
export function dismissUpdate() {
  if (state.update && state.phase !== "downloading") {
    try {
      localStorage.setItem(LATER_KEY, JSON.stringify({ version: state.update.version, at: Date.now() }));
    } catch {
      // Without storage the panel stays away only until the app restarts.
    }
  }
  set({ dismissed: true });
}

/** Marks an update screen as visible; returns the way to undo it. */
export function viewUpdate({ window: inWindow = false } = {}) {
  viewers += 1;
  if (inWindow) set({ windowOpen: true });
  return () => {
    viewers = Math.max(0, viewers - 1);
    if (!inWindow) return;
    // An offer just seen in the window need not appear again in the corner.
    const seen = ["available", "opened", "ready", "blocked"].includes(state.phase);
    set({ windowOpen: false, dismissed: state.dismissed || seen });
  };
}

/** Background checks: at start, every few hours, and again soon after one that failed. */
export function watchForUpdates(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let due = 0;
  let failures = 0;
  let stopped = false;

  const run = async () => {
    clearTimeout(timer);
    due = Infinity;
    const answered = await checkForUpdate({ quiet: true });
    if (stopped) return;
    failures = answered ? 0 : failures + 1;
    const wait = answered ? RECHECK_MS : RETRY_MS[failures - 1] ?? RECHECK_MS;
    due = Date.now() + wait;
    timer = setTimeout(run, wait);
  };
  // Timers stand still while a computer or phone sleeps.
  const onVisible = () => { if (document.visibilityState === "visible" && Date.now() >= due) void run(); };
  const onOnline = () => { if (failures > 0 && due !== Infinity) void run(); };

  void run();
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", onOnline);
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("online", onOnline);
  };
}
