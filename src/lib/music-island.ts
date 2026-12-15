import { isTauri } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { currentMonitor, getCurrentWindow, LogicalSize, PhysicalPosition } from "@tauri-apps/api/window";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { itemArtwork, itemSubtitle, itemTitle } from "./music-api";
import {
  currentItem,
  getMusicPlayerState,
  next,
  previous,
  seek,
  setExpanded,
  subscribeMusicPlayer,
  togglePlay,
  type MusicPlayerState,
} from "./music-player";
import {
  ISLAND_COMMAND_EVENT,
  ISLAND_COMPACT,
  ISLAND_EXPANDED,
  ISLAND_LABEL,
  ISLAND_READY_EVENT,
  ISLAND_STATE_EVENT,
  ISLAND_TOP,
  type IslandCommand,
  type IslandState,
} from "./island-protocol";
import { IS_MOBILE, IS_WINDOWS } from "./platform";

/*
 * A Dynamic Island for the desktop: while music plays and Anime3rb is in the
 * background (minimized or behind another app), a small pill floats at the
 * top centre of the screen with the song, outside the app. Hovering it opens
 * the controls; clicking the song brings the app back to Now Playing.
 * On iPhone the system's own Dynamic Island shows the song instead (Media
 * Session and background audio).
 */

let island: WebviewWindow | null = null;
let creating: Promise<WebviewWindow | null> | null = null;
let shown = false;
let expanded = false;
let appFocused = true;
/** The song the user closed the island for; it comes back with the next one. */
let dismissedFor: string | null = null;
let queue: Promise<void> = Promise.resolve();

function serialize(work: () => Promise<void>) {
  queue = queue.catch(() => {}).then(work);
}

async function create(): Promise<WebviewWindow | null> {
  const existing = await WebviewWindow.getByLabel(ISLAND_LABEL);
  if (existing) return existing;
  // Created visible at 1×1 and hidden once it exists, like the halo window:
  // WebView2 fails to register events in windows created hidden (Tauri issue
  // #15652), and the island would never hear the song.
  const window = new WebviewWindow(ISLAND_LABEL, {
    url: "island.html",
    title: "Anime3rb Now Playing",
    width: 1,
    height: 1,
    // WebView2 draws transparent windows; elsewhere the pill sits on black,
    // which reads as part of the island at the top of the screen.
    transparent: IS_WINDOWS,
    backgroundColor: IS_WINDOWS ? undefined : "#000000",
    decorations: false,
    shadow: false,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    visibleOnAllWorkspaces: true,
    // Showing it must not take focus from the app the user is in.
    focusable: false,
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
      void window.hide().catch(() => {}).finally(() => done(window));
    });
    void window.once("tauri://error", (event) => {
      console.warn("The music island couldn't be created", event.payload);
      done(null);
    });
  });
}

async function ensure(): Promise<WebviewWindow | null> {
  if (island) return island;
  const pending = (creating ??= create());
  try {
    island = await pending;
    return island;
  } finally {
    if (creating === pending) creating = null;
  }
}

/** Top centre of the screen the app is on. */
async function place(window: WebviewWindow) {
  const monitor = await currentMonitor().catch(() => null);
  const size = expanded ? ISLAND_EXPANDED : ISLAND_COMPACT;
  await window.setSize(new LogicalSize(size.width, size.height));
  if (!monitor) return;
  const scale = monitor.scaleFactor || 1;
  const x = monitor.position.x + Math.round((monitor.size.width - size.width * scale) / 2);
  const y = monitor.position.y + Math.round(ISLAND_TOP * scale);
  await window.setPosition(new PhysicalPosition(x, y));
}

function snapshot(state: MusicPlayerState): IslandState | null {
  const item = currentItem(state);
  if (!item || state.status === "idle") return null;
  return {
    title: itemTitle(item),
    subtitle: itemSubtitle(item),
    artwork: itemArtwork(item) ?? null,
    status: state.status,
    position: state.position,
    duration: state.duration,
    live: item.kind === "station",
    at: Date.now(),
  };
}

function wanted(state: MusicPlayerState): boolean {
  const item = currentItem(state);
  if (!item || appFocused) return false;
  if (dismissedFor && dismissedFor === (item.kind === "track" ? item.track.id : item.station.id)) return false;
  return state.status === "playing" || state.status === "loading" || state.status === "paused";
}

function update() {
  const state = getMusicPlayerState();
  const show = wanted(state);
  const payload = snapshot(state);
  serialize(async () => {
    if (show) {
      const window = await ensure();
      if (!window) return;
      if (payload) await emitTo(ISLAND_LABEL, ISLAND_STATE_EVENT, payload).catch(() => {});
      if (!shown) {
        expanded = false;
        await place(window).catch(() => {});
        await window.show().catch(() => {});
        shown = true;
      }
    } else if (shown && island) {
      await island.hide().catch(() => {});
      shown = false;
    }
  });
}

async function bringBack() {
  const main = getCurrentWindow();
  await main.unminimize().catch(() => {});
  await main.show().catch(() => {});
  await main.setFocus().catch(() => {});
  setExpanded(true);
}

function run(command: IslandCommand) {
  if (typeof command === "object") {
    if (command && typeof command.seek === "number" && Number.isFinite(command.seek)) seek(Math.max(0, command.seek));
    return;
  }
  switch (command) {
    case "toggle": togglePlay(); break;
    case "next": next(); break;
    case "previous": previous(); break;
    case "open": void bringBack(); break;
    case "dismiss": {
      const item = currentItem();
      dismissedFor = item ? (item.kind === "track" ? item.track.id : item.station.id) : null;
      update();
      break;
    }
    case "expand":
    case "collapse":
      expanded = command === "expand";
      serialize(async () => {
        if (island && shown) await place(island).catch(() => {});
      });
      break;
  }
}

let started = false;

/** Starts the island in the main window. Desktop app only. */
export function startMusicIsland() {
  if (started || IS_MOBILE || !isTauri() || getCurrentWindow().label !== "main") return;
  started = true;
  const main = getCurrentWindow();
  void main.isFocused().then((focused) => {
    appFocused = focused;
    update();
  }).catch(() => {});
  void main.onFocusChanged(({ payload }) => {
    appFocused = payload;
    update();
  });
  let lastKey = "";
  subscribeMusicPlayer(() => {
    const state = getMusicPlayerState();
    const item = currentItem(state);
    // The island follows the song, its state and its time.
    const key = `${item ? itemTitle(item) : ""}|${state.status}|${Math.floor(state.position)}|${state.index}`;
    if (key === lastKey) return;
    lastKey = key;
    if (item && dismissedFor && dismissedFor !== (item.kind === "track" ? item.track.id : item.station.id)) dismissedFor = null;
    update();
  });
  void listen<IslandCommand>(ISLAND_COMMAND_EVENT, ({ payload }) => run(payload));
  // A freshly loaded island asks for the song.
  void listen(ISLAND_READY_EVENT, () => update());
}
