import { getPreference, setPreference } from "./preferences";

export type AutoSkipKind = "opening" | "ending";
export type AutoSkipRange = { start: number; end: number; kind: AutoSkipKind };
export type AutoSkipPreferences = { opening: boolean; ending: boolean };

export function readAutoSkipOpeningPreference(): boolean {
  return getPreference("autoSkipOpening");
}

export function writeAutoSkipOpeningPreference(enabled: boolean): void {
  setPreference("autoSkipOpening", enabled);
}

export function readAutoSkipEndingPreference(): boolean {
  return getPreference("autoSkipEnding");
}

export function writeAutoSkipEndingPreference(enabled: boolean): void {
  setPreference("autoSkipEnding", enabled);
}

/** A stable per-episode identity used to prevent repeated seeks for one marker. */
export function autoSkipRangeKey(range: AutoSkipRange): string {
  return `${range.kind}:${range.start}:${range.end}`;
}

/**
 * Return the first enabled, verified marker containing the playhead.
 * Invalid or out-of-duration intervals are ignored rather than guessed or clamped.
 */
export function findAutoSkipRange(
  currentTime: number,
  duration: number,
  ranges: readonly AutoSkipRange[],
  preferences: AutoSkipPreferences,
  handled: ReadonlySet<string>,
): AutoSkipRange | null {
  if (
    !Number.isFinite(currentTime) ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    currentTime < 0 ||
    currentTime >= duration
  ) return null;

  return ranges.find((range) => {
    if (
      !Number.isFinite(range.start) ||
      !Number.isFinite(range.end) ||
      range.start < 0 ||
      range.end <= range.start ||
      range.end > duration
    ) return false;

    const enabled = range.kind === "opening"
      ? preferences.opening
      : range.kind === "ending"
        ? preferences.ending
        : false;

    return enabled &&
      !handled.has(autoSkipRangeKey(range)) &&
      currentTime >= range.start &&
      currentTime < range.end;
  }) ?? null;
}
