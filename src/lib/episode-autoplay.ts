let armedUrl: string | null = null;

/** Remember that navigation to this episode should start playback. */
export function armEpisodeAutoplay(url: string): void {
  armedUrl = url;
}

/** One-shot: consume the armed intent when that episode loads. */
export function consumeEpisodeAutoplay(url: string): boolean {
  const armed = armedUrl === url;
  if (armed) armedUrl = null;
  return armed;
}
