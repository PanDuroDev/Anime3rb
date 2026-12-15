import { afterEach, expect, it } from "vitest";
import { lyricRows, sungLine } from "./lyrics-timing";

const lyrics = {
  synced: [0, 10_000, 20_000].map((timeMs, index) => ({ timeMs, text: `Line ${index + 1}` })),
  plain: null,
  instrumental: false,
  durationSeconds: 200,
};

afterEach(() => localStorage.removeItem("music-lyrics-offsets-2"));

it("follows the song, a little early", () => {
  expect(sungLine(lyrics, "a", 9.8, 201)).toBe(1);
  expect(sungLine(lyrics, "a", 9.5, 201)).toBe(0);
  expect(sungLine(null, "a", 15, 201)).toBe(-1);
});

it("waits for the listener's timing on another cut, then uses it", () => {
  expect(sungLine(lyrics, "a", 15, 230)).toBe(-1);
  localStorage.setItem("music-lyrics-offsets-2", JSON.stringify({ a: 30_000 }));
  expect(sungLine(lyrics, "a", 45, 230)).toBe(1);
});

it("gives rests a row of their own", () => {
  const rows = lyricRows([
    { timeMs: 12_000, text: "First", endMs: 15_000 },
    { timeMs: 16_000, text: "Second", endMs: 18_000 },
    { timeMs: 30_000, text: "Third" },
    { timeMs: 33_000, text: "" },
    { timeMs: 34_000, text: "Fourth" },
    { timeMs: 36_000, text: " " },
    { timeMs: 50_000, text: "Fifth" },
    { timeMs: 52_000, text: "" },
  ]);
  expect(rows.map((row) => [row.timeMs, row.rest ? "rest" : row.text])).toEqual([
    [0, "rest"], [12_000, "First"], [16_000, "Second"], [18_000, "rest"], [30_000, "Third"],
    [34_000, "Fourth"], [36_000, "rest"], [50_000, "Fifth"],
  ]);
  expect(rows[0].words?.map((dot) => dot.endMs)).toEqual([4000, 8000, 12_000]);
  expect(lyricRows([{ timeMs: 1000, text: "Straight in" }])).toHaveLength(1);
});
