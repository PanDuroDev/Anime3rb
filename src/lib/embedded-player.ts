import type { PlaybackTarget, Source } from "./api";

export const EMBEDDED_PLAYER_HOSTS = {
  // Shared file hosts used by TopCinema and ArabSeed servers. They run in an
  // opaque sandbox. Keep in sync with `embedded_player_provider` in Rust.
  filehost: [
    "topcinema.media",
    "web.topcinema.cam",
    "web10.topcinema.cam",
    "anafast.org",
    "bysejikuar.com",
    "dsvplay.com",
    "hgcloud.to",
    "luluvdo.com",
    "mixdrop.top",
    "mp4plus.org",
    "mp5.okhd.site",
    "play.abyssplayer.com",
    "rty1.film77.xyz",
    "streamhls.to",
    "upzur.com",
    "vidara.to",
    "vidmoly.net",
    "vidoba.org",
    "vidspeed.org",
    "vidspeeds.org",
    "voe.sx",
    // topcineema.com servers (December 2026).
    "byseqekaho.com",
    "d0o0d.com",
    "down.vidtube.one",
    "firestream.to",
    "goodstream.one",
    "lulustream.com",
    "mixdrop.ps",
    "ok.ru",
    "okstream.online",
    "streamhide.online",
    "streamtape.cc",
    "updown.cam",
    "uptostream.com",
    "uqload.co",
    "uqload.cx",
    "uqload.io",
    "uqload.is",
    "uqload.net",
    // ArabSeed servers (December 2026).
    "vidmoly.org",
    "bysezejataos.com",
    "playmogo.com",
    // Ahwak TV servers (December 2026).
    "1vid.xyz",
    "bysesukior.com",
    "send.now",
    "uqload.vc",
    // Qissat Eshq servers (December 2026).
    "arabhd.onl",
    "arabveturk.com",
    "extreamnow.org",
    "iplayerhls.com",
  ],
  cinesrc: ["cinesrc.st"],
  vidfast: ["vidfast.vc"],
  // Official series, in YouTube's own player (components/player/YouTubeEmbed.tsx).
  youtube: ["www.youtube-nocookie.com"],
  // Opened as a page in a window, never framed (components/player/DailymotionPage.tsx).
  dailymotion: ["www.dailymotion.com"],
} as const;

export type EmbeddedPlaybackTarget = Extract<PlaybackTarget, { type: "embed" }>;

export function isAllowedEmbeddedPlayerTarget(target: EmbeddedPlaybackTarget): boolean {
  const hosts = EMBEDDED_PLAYER_HOSTS[target.provider as keyof typeof EMBEDDED_PLAYER_HOSTS];
  if (!hosts || typeof target.url !== "string") return false;

  try {
    const url = new URL(target.url);
    const hostname = url.hostname.toLowerCase();
    return (
      url.protocol === "https:" &&
      (hosts as readonly string[]).includes(hostname) &&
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
