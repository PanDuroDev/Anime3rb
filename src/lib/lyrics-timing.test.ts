import { afterEach, expect, it } from "vitest";
import { sungLine } from "./lyrics-timing";

const lyrics = {
  synced: [0, 10_000, 20_000].map((timeMs, index) => ({ timeMs, text: `Line ${index + 1}` })),
  plain: null,
  instrumental: false,
  durationSeconds: 200,
};

afterEach(() => localStorage.removeItem("music-lyrics-offsets"));

it("follows the song, a little early", () => {
  expect(sungLine(lyrics, "a", 9.8, 201)).toBe(1);
  expect(sungLine(lyrics, "a", 9.5, 201)).toBe(0);
  expect(sungLine(null, "a", 15, 201)).toBe(-1);
});

it("waits for the listener's timing on another cut, then uses it", () => {
  expect(sungLine(lyrics, "a", 15, 230)).toBe(-1);
  localStorage.setItem("music-lyrics-offsets", JSON.stringify({ a: 30_000 }));
  expect(sungLine(lyrics, "a", 45, 230)).toBe(1);
});
