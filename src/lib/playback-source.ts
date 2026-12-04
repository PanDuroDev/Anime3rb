import type { Source } from "./api";
import { isAllowedMediaHost } from "./media-hosts";

export type PlaybackSourceKind = "hls" | "dash" | "matroska" | "native";
export type PlaybackRequestSource = Pick<Source, "src" | "mime" | "headers" | "referer">;

const HLS_MIME_TYPES = new Set([
  "application/vnd.apple.mpegurl",
  "application/x-mpegurl",
  "audio/mpegurl",
  "audio/x-mpegurl",
]);
const DASH_MIME_TYPES = new Set(["application/dash+xml"]);
const MATROSKA_MIME_TYPES = new Set(["video/x-matroska", "video/matroska"]);

// A fixed allowlist prevents provider payloads from choosing arbitrary HTTP header names.
const ALLOWED_REQUEST_HEADERS = new Set([
  "accept",
  "accept-language",
  "authorization",
  "x-requested-with",
]);

export function classifyPlaybackSource(source: Pick<Source, "src" | "mime">): PlaybackSourceKind {
  const mime = (source.mime ?? "").split(";")[0].trim().toLowerCase();
  let path = source.src.split("?")[0].split("#")[0].toLowerCase();
  try {
    path = new URL(source.src).pathname.toLowerCase();
  } catch {
    // The Rust command validates HTTPS URLs before they reach this helper.
  }

  if (HLS_MIME_TYPES.has(mime) || path.endsWith(".m3u8")) return "hls";
  if (DASH_MIME_TYPES.has(mime) || path.endsWith(".mpd")) return "dash";
  if (MATROSKA_MIME_TYPES.has(mime) || path.endsWith(".mkv")) return "matroska";
  return "native";
}

export function filterPlaybackRequestHeaders(
  headers: Record<string, string> | undefined,
): Record<string, string> {
  const filtered: Record<string, string> = {};
  if (!headers || typeof headers !== "object") return filtered;

  for (const [rawName, rawValue] of Object.entries(headers)) {
    const name = rawName.toLowerCase();
    if (!ALLOWED_REQUEST_HEADERS.has(name) || typeof rawValue !== "string") continue;
    const value = rawValue.trim();
    if (!value || value.length > 2048 || /[^\x20-\x7e]/.test(value)) continue;
    filtered[name] = value;
  }
  return filtered;
}

function safePlaybackUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    const isIpLiteral = host.includes(":") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
    const localHost =
      host === "localhost" ||
      [".localhost", ".local", ".internal", ".lan", ".home.arpa"].some(suffix => host.endsWith(suffix));
    if (
      url.protocol !== "https:" ||
      (url.port !== "" && url.port !== "443") ||
      !host.includes(".") ||
      isIpLiteral ||
      localHost ||
      !isAllowedMediaHost(host) ||
      url.username ||
      url.password ||
      url.hash
    ) return undefined;
    return url;
  } catch {
    return undefined;
  }
}

function safeReferer(value: string | null | undefined): string | undefined {
  return value ? safePlaybackUrl(value)?.href : undefined;
}

export function hasPlaybackRequestOverrides(source: PlaybackRequestSource): boolean {
  return Object.keys(filterPlaybackRequestHeaders(source.headers)).length > 0 ||
    safeReferer(source.referer) !== undefined;
}

/** Build each HLS request from a safe HTTPS resource URL and the source's fixed header allowlist. */
export function buildHlsRequest(
  url: string,
  initParams: RequestInit,
  source: PlaybackRequestSource,
): Request {
  const requestUrl = safePlaybackUrl(url);
  if (!requestUrl) throw new TypeError("Blocked an unsupported HLS resource URL.");

  const sourceUrl = safePlaybackUrl(source.src);
  const headers = new Headers(initParams.headers);
  for (const [name, value] of Object.entries(filterPlaybackRequestHeaders(source.headers))) {
    // Never leak credentials to a second host referenced by a playlist.
    if (name === "authorization" && sourceUrl?.origin !== requestUrl.origin) continue;
    headers.set(name, value);
  }

  const referer = safeReferer(source.referer);
  return new Request(requestUrl.href, {
    ...initParams,
    headers,
    ...(referer
      ? { referrer: referer, referrerPolicy: "unsafe-url" as ReferrerPolicy }
      : {}),
  });
}
