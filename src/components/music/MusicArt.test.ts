import { expect, it } from "vitest";
import { readAccent } from "./MusicArt";

const pixels = (...colors: [number, number, number, number][]) =>
  new Uint8ClampedArray(colors.flatMap(([r, g, b, count]) => Array.from({ length: count }, () => [r, g, b, 255]).flat()));
const hue = (accent: string) => Number(/^hsl\((\d+)/.exec(accent)?.[1]);

it("takes the vivid colour of a cover, not its large dull areas", () => {
  expect(Math.abs(hue(readAccent(pixels([20, 20, 24, 400], [90, 100, 90, 100], [20, 60, 230, 76]))) - 229)).toBeLessThan(15);
});

it.each([["blue", [18, 100, 255], 219], ["orange", [255, 122, 24], 25], ["red", [230, 20, 30], 357]] as const)(
  "keeps the hue of a one-colour %s cover vivid",
  (_name, [r, g, b], expected) => {
    const accent = readAccent(pixels([r, g, b, 576]));
    const apart = Math.abs(hue(accent) - expected);
    expect(Math.min(apart, 360 - apart)).toBeLessThanOrEqual(11);
    expect(Number(/ (\d+)%/.exec(accent)?.[1])).toBeGreaterThan(80);
  },
);

it("gives a near-white for a grey cover", () => {
  expect(readAccent(pixels([0, 0, 0, 300], [128, 128, 130, 276]))).toBe("hsl(240 6% 92%)");
});
