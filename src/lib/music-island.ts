import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { itemArtwork, itemSubtitle, itemTitle } from "./music-api";
import {
  currentItem,
  cycleRepeat,
  getMusicPlayerState,
  next,
  previous,
  seek,
  setExpanded,
  subscribeMusicPlayer,
  togglePlay,
  toggleShuffle,
  type MusicPlayerState,
} from "./music-player";
import {
  ISLAND_COMMAND_EVENT,
  traceIsland,
  type IslandCommand,
  type IslandState,
} from "./island-protocol";
import { IS_MOBILE } from "./platform";

/*
 * A Dynamic Island for the desktop: while music plays and Anime3rb is in the
 * background (minimized or behind another app), a small pill floats at the
 * top centre of the screen with the song, outside the app. Hovering it opens
 * the controls; clicking the song brings the app back to Now Playing.
 * Phones show theirs inside the app (see PhoneIsland). On iPhone the system's own Dynamic Island shows the song instead (Media
 * Session and background audio).
 *
 * Rust owns the island's window (see music/island.rs): this page only tells
 * it what to show. Creating, placing and showing the window from here through
 * Tauri's window commands hung on Windows.
 */

let appFocused = true;
/** The song the user closed the island for; it comes back with the next one. */
let dismissedFor: string | null = null;
let sending = false;
let pending = false;

/** What an island shows of the player; nothing while no song is loaded. */
export function islandState(state: MusicPlayerState): IslandState | null {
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
    shuffle: state.shuffle,
    repeat: state.repeat,
    track: item.kind === "track" ? item.track : null,
    at: Date.now(),
  };
}

function wanted(state: MusicPlayerState): boolean {
  const item = currentItem(state);
  if (!item || appFocused) return false;
  if (dismissedFor && dismissedFor === (item.kind === "track" ? item.track.id : item.station.id)) return false;
  return state.status === "playing" || state.status === "loading" || state.status === "paused";
}

/** Sends the latest state; one call at a time, the newest wins. */
function update() {
  if (sending) {
    pending = true;
    return;
  }
  sending = true;
  const state = getMusicPlayerState();
  invoke("music_island_set", { state: islandState(state), show: wanted(state) })
    .catch((error) => traceIsland(`music_island_set failed: ${String(error)}`))
    .finally(() => {
      sending = false;
      if (pending) {
        pending = false;
        update();
      }
    });
}

async function bringBack() {
  // Rust has already brought the window back.
  setExpanded(true);
}

/** Does what an island's button asks for. */
export function runIslandCommand(command: IslandCommand) {
  if (typeof command === "object") {
    if (command && typeof command.seek === "number" && Number.isFinite(command.seek)) seek(Math.max(0, command.seek));
    return;
  }
  switch (command) {
    case "toggle": togglePlay(); break;
    case "next": next(); break;
    case "previous": previous(); break;
    case "shuffle": toggleShuffle(); break;
    case "repeat": cycleRepeat(); break;
    case "open": void bringBack(); break;
    case "dismiss": {
      const item = currentItem();
      dismissedFor = item ? (item.kind === "track" ? item.track.id : item.station.id) : null;
      update();
      break;
    }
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
    traceIsland(`app focused: ${payload}, song: ${currentItem() ? itemTitle(currentItem()!) : "none"}, status: ${getMusicPlayerState().status}`);
    update();
  });
  traceIsland("started");
  let lastKey = "";
  subscribeMusicPlayer(() => {
    const state = getMusicPlayerState();
    const item = currentItem(state);
    // The island follows the song, its state and its time.
    const key = `${item ? itemTitle(item) : ""}|${state.status}|${Math.floor(state.position)}|${state.index}|${state.shuffle}|${state.repeat}`;
    if (key === lastKey) return;
    lastKey = key;
    if (item && dismissedFor && dismissedFor !== (item.kind === "track" ? item.track.id : item.station.id)) dismissedFor = null;
    update();
  });
  void listen<IslandCommand>(ISLAND_COMMAND_EVENT, ({ payload }) => runIslandCommand(payload));

}
