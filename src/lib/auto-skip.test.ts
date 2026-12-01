import { beforeEach, expect, it, vi } from "vitest";
import {
  autoSkipRangeKey,
  findAutoSkipRange,
  readAutoSkipEndingPreference,
  readAutoSkipOpeningPreference,
  writeAutoSkipEndingPreference,
  writeAutoSkipOpeningPreference,
  type AutoSkipRange,
} from "./auto-skip";

const opening: AutoSkipRange = { start: 90, end: 180, kind: "opening" };
const ending: AutoSkipRange = { start: 1200, end: 1400, kind: "ending" };

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it("keeps opening and ending auto-skip disabled by default", () => {
  expect(readAutoSkipOpeningPreference()).toBe(false);
  expect(readAutoSkipEndingPreference()).toBe(false);
});

it("persists opening and ending choices independently in shared preferences", () => {
  writeAutoSkipOpeningPreference(true);
  expect(readAutoSkipOpeningPreference()).toBe(true);
  expect(readAutoSkipEndingPreference()).toBe(false);

  writeAutoSkipEndingPreference(true);
  writeAutoSkipOpeningPreference(false);
  expect(readAutoSkipOpeningPreference()).toBe(false);
  expect(readAutoSkipEndingPreference()).toBe(true);
});

it("waits for a preference change before seeking an interval already under the playhead", () => {
  const handled = new Set<string>();
  const ranges = [opening];

  expect(findAutoSkipRange(100, 1200, ranges, { opening: false, ending: false }, handled)).toBeNull();
  expect(findAutoSkipRange(100, 1200, ranges, { opening: true, ending: false }, handled)).toEqual(opening);
});

it("checks both boundaries and refuses invalid or out-of-duration ranges", () => {
  const malformed = [
    { start: -1, end: 20, kind: "opening" },
    { start: 20, end: 20, kind: "opening" },
    { start: 30, end: 1201, kind: "opening" },
  ] as AutoSkipRange[];

  const preferences = { opening: true, ending: true };
  expect(findAutoSkipRange(89.99, 1200, [opening], preferences, new Set())).toBeNull();
  expect(findAutoSkipRange(90, 1200, [opening], preferences, new Set())).toEqual(opening);
  expect(findAutoSkipRange(180, 1200, [opening], preferences, new Set())).toBeNull();
  expect(findAutoSkipRange(100, 1200, malformed, preferences, new Set())).toBeNull();
  expect(findAutoSkipRange(Number.NaN, 1200, [opening], preferences, new Set())).toBeNull();
  expect(findAutoSkipRange(100, Number.POSITIVE_INFINITY, [opening], preferences, new Set())).toBeNull();
});

it("does not apply the same interval twice in one episode", () => {
  const handled = new Set<string>();
  const preferences = { opening: true, ending: true };

  const first = findAutoSkipRange(100, 1200, [opening], preferences, handled);
  expect(first).toEqual(opening);
  handled.add(autoSkipRangeKey(first!));

  // Even a manual seek back into this range cannot trigger a second automatic seek.
  expect(findAutoSkipRange(100, 1200, [opening], preferences, handled)).toBeNull();
});

it("selects only the marker kind whose preference is enabled", () => {
  expect(findAutoSkipRange(1250, 1420, [ending], { opening: true, ending: false }, new Set())).toBeNull();
  expect(findAutoSkipRange(1250, 1420, [ending], { opening: false, ending: true }, new Set())).toEqual(ending);
});

it("does not interrupt playback when browser storage is unavailable", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("Storage unavailable");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Storage unavailable");
  });

  expect(readAutoSkipOpeningPreference()).toBe(false);
  expect(() => writeAutoSkipOpeningPreference(true)).not.toThrow();
  expect(() => writeAutoSkipEndingPreference(true)).not.toThrow();
});
