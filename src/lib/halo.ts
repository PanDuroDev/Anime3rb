import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWindow, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/window";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { AmbientState, IS_DESKTOP, haloBounds } from "./ambient";

const LABEL = "ambient";

let halo: WebviewWindow | null = null;
let creating: Promise<WebviewWindow | null> | null = null;
let watching = false;

// Creating a window from a command would deadlock; this goes through the async
// `create_webview_window` command, so the UI thread keeps running.
async function create(): Promise<WebviewWindow | null> {
  const existing = await WebviewWindow.getByLabel(LABEL);
  if (existing) return existing;

  const window = new WebviewWindow(LABEL, {
    url: "ambient.html",
    title: "Anime3rb ambient",
    width: 320,
    height: 200,
    transparent: true,
    decorations: false,
    shadow: false,
    skipTaskbar: true,
    resizable: false,
    focus: false,
    visible: false,
  });

  return new Promise((resolve) => {
    let settled = false;
    const done = (value: WebviewWindow | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    void window.once("tauri://created", () => {
      void window.setIgnoreCursorEvents(true).catch(() => {});
      done(window);
    });
    void window.once("tauri://error", () => done(null));
  });
}

async function ensure(): Promise<WebviewWindow | null> {
  if (halo) return halo;
  creating ??= create();
  const window = await creating;
  creating = null;
  halo = window;
  return window;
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

export async function showHalo(): Promise<void> {
  if (!IS_DESKTOP) return;
  const window = await ensure();
  if (!window) return;
  await place(window).catch(() => {});
  await window.show().catch(() => {});
  follow(window);
  // Showing a window activates it; give the app window the focus back so the
  // halo cannot cover the player or eat clicks.
  await getCurrentWindow().setFocus().catch(() => {});
}

export async function hideHalo(): Promise<void> {
  if (!IS_DESKTOP) return;
  await halo?.hide().catch(() => {});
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
