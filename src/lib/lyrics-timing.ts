/**
 * Following a song's synced lyrics: which line is sung, whether the lyrics
 * were timed to this cut of the song, and the listener's timing per song.
 * Shared by the Now Playing lyrics and the desktop island.
 */
import type { LyricLine, MusicLyrics } from "./music-api";

export function activeLyricIndex(lines: LyricLine[], ms: number): number {
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (lines[middle].timeMs <= ms) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/** A line as shown: one that is sung, or a rest where only music plays. */
export type LyricRow = LyricLine & { rest?: boolean };

/** Music alone for this long gets a row of its own. */
export const REST_MS = 5000;

/**
 * The lines with the song's rests between them, so the lyrics wait through an
 * intro or a solo instead of staying on a line that is over. A rest counts
 * down with three dots. Blank lines, which mark the end of singing in files
 * timed by line, become rests too, or go when they are short.
 */
export function lyricRows(lines: LyricLine[]): LyricRow[] {
  const rows: LyricRow[] = [];
  const rest = (from: number, to: number) => {
    if (to - from < REST_MS) return;
    const third = (to - from) / 3;
    const words = ["● ", "● ", "●"].map((text, index) => ({
      text,
      startMs: from + third * index,
      endMs: from + third * (index + 1),
    }));
    rows.push({ timeMs: from, endMs: to, text: "● ● ●", words, rest: true });
  };
  // Where the singing last stopped, when that is known.
  let silentFrom: number | null = 0;
  for (const line of lines) {
    if (!line.text.trim()) {
      silentFrom ??= line.timeMs;
      continue;
    }
    if (silentFrom !== null) rest(silentFrom, line.timeMs);
    rows.push(line);
    silentFrom = line.endMs ?? null;
  }
  return rows;
}

/* How far a song's lyrics are moved from their own timing, per song. */
// "-2": word timing changed which lyrics a song gets, so timing set for the
// earlier ones would move these wrongly.
const OFFSETS_KEY = "music-lyrics-offsets-2";
const OFFSETS_LIMIT = 300;
/** A video this much longer or shorter than the lyrics' recording is another cut. */
export const LYRICS_LENGTH_TOLERANCE_S = 2.5;

function readOffsets(): Record<string, number> {
  try {
    const value = JSON.parse(localStorage.getItem(OFFSETS_KEY) ?? "{}");
    return value && typeof value === "object" ? value as Record<string, number> : {};
  } catch {
    return {};
  }
}

export function lyricsOffset(id: string): number | undefined {
  const value = readOffsets()[id];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

const offsetListeners = new Set<(id: string) => void>();

/** Told of every timing change, with the song's id. Returns the way to stop. */
export function onLyricsOffsetChange(listener: (id: string) => void): () => void {
  offsetListeners.add(listener);
  return () => {
    offsetListeners.delete(listener);
  };
}

export function saveLyricsOffset(id: string, offset: number | undefined) {
  const offsets = readOffsets();
  delete offsets[id];
  if (offset !== undefined) offsets[id] = Math.round(offset);
  const kept = Object.entries(offsets).slice(-OFFSETS_LIMIT);
  try {
    localStorage.setItem(OFFSETS_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Timing just isn't remembered.
  }
  for (const listener of offsetListeners) listener(id);
}

/** Whether the lyrics were timed to another recording than this one: another version, or another length. */
export function lyricsMismatch(lyrics: MusicLyrics, duration: number): boolean {
  if (lyrics.otherVersion) return true;
  const timed = lyrics.durationSeconds ?? 0;
  return duration > 0 && timed > 0 && Math.abs(duration - timed) > LYRICS_LENGTH_TOLERANCE_S;
}

/**
 * The line sung at `seconds` into the song, or -1: none yet, or lyrics that
 * don't follow this cut until the listener syncs them.
 */
export function sungLine(lyrics: MusicLyrics | null | undefined, id: string, seconds: number, duration: number): number {
  const lines = lyrics?.synced;
  if (!lyrics || !lines?.length) return -1;
  const offset = lyricsOffset(id);
  if (offset === undefined && lyricsMismatch(lyrics, duration)) return -1;
  // Lines change a little early, as Apple Music does, so they feel on time.
  return activeLyricIndex(lines, seconds * 1000 + 250 - (offset ?? 0));
}
