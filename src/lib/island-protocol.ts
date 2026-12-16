/**
 * What the main window tells the Now Playing island, and what it sends back.
 * Rust owns the island's window and passes both along (music/island.rs).
 */

/** The island's buttons, sent from Rust to the main window. */
export const ISLAND_COMMAND_EVENT = "music-island-command";

import type { MusicTrack } from "./music-api";
import type { RepeatMode } from "./music-player";

export type IslandState = {
  title: string;
  subtitle: string;
  /** The artwork's https address; the island loads it through `music_image`. */
  artwork: string | null;
  status: "loading" | "playing" | "paused" | "error";
  position: number;
  duration: number;
  live: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  /** The song, so the island can fetch and follow its lyrics; none for radio. */
  track?: MusicTrack | null;
  /** When `position` was read (ms since the epoch), so the island can run the clock. */
  at: number;
};

export type IslandCommand =
  | "toggle" | "next" | "previous" | "shuffle" | "repeat" | "open" | "dismiss" | "expand" | "collapse"
  /** Jump to this many seconds into the song. */
  | { seek: number };

/** While developing, the island's steps go to the dev log (see music_island_trace). */
export function traceIsland(message: string) {
  if (!import.meta.env.DEV) return;
  void import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke("music_island_trace", { message }))
    .catch(() => {});
}
