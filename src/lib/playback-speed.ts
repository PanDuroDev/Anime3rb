export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export type PlaybackRate = (typeof PLAYBACK_RATES)[number];

export const DEFAULT_PLAYBACK_RATE: PlaybackRate = 1;

export function isPlaybackRate(value: unknown): value is PlaybackRate {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    (PLAYBACK_RATES as readonly number[]).includes(value);
}

export function formatPlaybackRate(rate: PlaybackRate): string {
  return `${rate}×`;
}

/** Apply only rates offered by the player and fail closed if the media element rejects one. */
export function applyPlaybackRate(
  video: HTMLVideoElement | null,
  value: unknown,
): boolean {
  if (!video || !isPlaybackRate(value)) return false;

  try {
    video.playbackRate = value;
    return Math.abs(video.playbackRate - value) < 0.001;
  } catch {
    return false;
  }
}
