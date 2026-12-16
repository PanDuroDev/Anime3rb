import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWindow, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/window";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { AmbientState, IS_DESKTOP as DESKTOP, haloBounds } from "./ambient";

// The halo is a transparent window around the main one. WebView2 draws it
// transparent; macOS needs a private API for that and Linux a compositor, so
// elsewhere it would be an opaque frame.
const IS_DESKTOP = DESKTOP && typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent || "");

const LABEL = "ambient";

let halo: WebviewWindow | null = null;
let creating: Promise<WebviewWindow | null> | null = null;
let watching = false;

// Creating a window from a command would deadlock; this goes through the async
// `create_webview_window` command, so the UI thread keeps running.
async function create(): Promise<WebviewWindow | null> {
  const existing = await WebviewWindow.getByLabel(LABEL);
  if (existing) return existing;

  // Start visible rather than creating a hidden WebView. Tauri issue #15652
  // reports WebView2 event-registration failures for dynamically hidden windows.
  // A transparent 1×1 bootstrap avoids exposing the unpositioned halo.
  const window = new WebviewWindow(LABEL, {
    url: "ambient.html",
    title: "Kurogane ambient",
    width: 1,
    height: 1,
    transparent: true,
    decorations: false,
    shadow: false,
    skipTaskbar: true,
    resizable: false,
    focus: false,
    visible: true,
  });

  return new Promise((resolve) => {
    let settled = false;
    const done = (value: WebviewWindow | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    void window.once("tauri://created", () => {
      void (async () => {
        await window.setIgnoreCursorEvents(true).catch(() => {});
        halo = window;
        // The WebView was initialized while visible; keep it hidden until the
        // player has a source and explicitly requests the cinematic halo.
        await window.hide().catch(() => {});
        done(window);
      })();
    });
    void window.once("tauri://error", () => done(null));
  });
}

async function ensure(): Promise<WebviewWindow | null> {
  if (halo) return halo;

  const pending = creating ??= create();
  try {
    const window = await pending;
    if (creating === pending) {
      creating = null;
      halo = window;
    }
    return window;
  } catch (error) {
    // Do not leave a rejected creation promise cached forever; later attempts
    // must be able to retry if Tauri could not create the window this time.
    if (creating === pending) creating = null;
    throw error;
  }
}

async function place(window: WebviewWindow): Promise<void> {
  const main = getCurrentWindow();
  const [position, size] = await Promise.all([main.outerPosition(), main.outerSize()]);
  const box = haloBounds(position, size);
  await window.setPosition(new PhysicalPosition(box.x, box.y));
  await window.setSize(new PhysicalSize(box.width, box.height));
}

function follow(window: WebviewWindow): void {
  if (watching) return;
  watching = true;
  const update = () => void place(window).catch(() => {});
  const main = getCurrentWindow();
  void main.onMoved(update);
  void main.onResized(update);
}

let visibilityRevision = 0;
let visibilityQueue: Promise<void> = Promise.resolve();

/** Serialize visibility changes so a late create/show cannot undo a newer hide. */
function setHaloVisibility(visible: boolean): Promise<void> {
  const revision = ++visibilityRevision;
  const operation = visibilityQueue.catch(() => {}).then(async () => {
    if (revision !== visibilityRevision) return;

    let window: WebviewWindow | null;
    try {
      window = visible ? await ensure() : halo;
    } catch {
      return;
    }
    if (!window || revision !== visibilityRevision) return;

    if (!visible) {
      await window.hide().catch(() => {});
      return;
    }

    await place(window).catch(() => {});
    if (revision !== visibilityRevision) return;

    await window.show().catch(() => {});
    if (revision !== visibilityRevision) {
      await window.hide().catch(() => {});
      return;
    }

    follow(window);
    // Showing a window can activate it; restore focus to the player window.
    await getCurrentWindow().setFocus().catch(() => {});
    if (revision !== visibilityRevision) await window.hide().catch(() => {});
  });

  visibilityQueue = operation;
  return operation;
}

export async function showHalo(): Promise<void> {
  if (!IS_DESKTOP) return;
  await setHaloVisibility(true);
}

export async function hideHalo(): Promise<void> {
  if (!IS_DESKTOP) return;
  await setHaloVisibility(false);
}

/** Build the halo window hidden so the first show is instant instead of loading. */
export async function prepareHalo(): Promise<void> {
  if (!IS_DESKTOP) return;
  await ensure().catch(() => null);
}

export function syncHalo(state: AmbientState): void {
  if (!IS_DESKTOP || !halo) return;
  void emitTo(LABEL, "ambient-state", state).catch(() => {});
}

export function disposeHalo(): void {
  syncHalo({ src: "", time: 0, playing: false });
  void hideHalo();
}
