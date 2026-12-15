/** What the main window tells the Now Playing island, and what it sends back. */

export const ISLAND_LABEL = "music-island";
export const ISLAND_STATE_EVENT = "music-island-state";
export const ISLAND_COMMAND_EVENT = "music-island-command";
export const ISLAND_READY_EVENT = "music-island-ready";

export type IslandState = {
  title: string;
  subtitle: string;
  /** The artwork's https address; the island loads it through `music_image`. */
  artwork: string | null;
  status: "loading" | "playing" | "paused" | "error";
  position: number;
  duration: number;
  live: boolean;
  /** When `position` was read (ms since the epoch), so the island can run the clock. */
  at: number;
};

export type IslandCommand =
  | "toggle" | "next" | "previous" | "open" | "dismiss" | "expand" | "collapse"
  /** Jump to this many seconds into the song. */
  | { seek: number };

/** The island's two sizes, in logical pixels. */
export const ISLAND_COMPACT = { width: 340, height: 46 };
export const ISLAND_EXPANDED = { width: 420, height: 156 };
/** Gap from the top of the screen. */
export const ISLAND_TOP = 10;
