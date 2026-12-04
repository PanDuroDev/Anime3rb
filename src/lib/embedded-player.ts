import type { PlaybackTarget, Source } from "./api";

export const EMBEDDED_PLAYER_HOSTS = {
  topcinema: ["topcinema.media", "web.topcinema.cam", "web10.topcinema.cam"],
} as const;

export type EmbeddedPlaybackTarget = Extract<PlaybackTarget, { type: "embed" }>;

export function isAllowedEmbeddedPlayerTarget(target: EmbeddedPlaybackTarget): boolean {
  const hosts = EMBEDDED_PLAYER_HOSTS[target.provider as keyof typeof EMBEDDED_PLAYER_HOSTS];
  if (!hosts || typeof target.url !== "string") return false;

  try {
    const url = new URL(target.url);
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    return (
      url.protocol === "https:" &&
      hosts.includes(hostname as (typeof EMBEDDED_PLAYER_HOSTS.topcinema)[number]) &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash
    );
  } catch {
    return false;
  }
}

/**
 * Older/native direct-source responses are treated as direct media. An embed
 * is accepted only when the target and legacy src alias agree and its exact
 * provider host is on the frontend allowlist.
 */
export function resolvePlaybackTarget(source: Source): PlaybackTarget | null {
  const target = source.target;
  if (!target) {
    return source.src ? { type: "direct", url: source.src } : null;
  }

  if (target.url !== source.src) return null;
  if (target.type === "direct") return target;
  return isAllowedEmbeddedPlayerTarget(target) ? target : null;
}
