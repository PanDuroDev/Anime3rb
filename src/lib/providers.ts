/**
 * TypeScript mirror of the Rust provider contracts in `src-tauri/src/providers.rs`.
 * Keep field names in sync; Rust serializes with camelCase.
 */

export const ANIME3RB_PROVIDER_ID = "anime3rb";
export const CNO_PROVIDER_ID = "cno";
export const TOPCINEMA_PROVIDER_ID = "topcinema";

export type Capability =
  | "movies"
  | "series"
  | "anime"
  | "subtitles"
  | "servers"
  | "embeds";

export const CAPABILITIES: readonly Capability[] = [
  "movies",
  "series",
  "anime",
  "subtitles",
  "servers",
  "embeds",
];

export type Capabilities = Record<Capability, boolean>;

export type ProviderEntry = {
  id: string;
  name: string;
  capabilities: Capabilities;
};

export type MediaKind = "movie" | "series" | "anime";

export type MediaWork = {
  id: string;
  provider: string;
  kind: MediaKind;
  title: string;
  url: string;
  image: string;
  description: string;
  genres: string[];
};

export type PlaybackItem = {
  id: string;
  workId: string;
  number: number;
  title: string;
  url: string;
};

export type SubtitleFormat = "vtt" | "srt";

export type SubtitleTrack = {
  id: string;
  label: string;
  language: string;
  url: string;
  format?: SubtitleFormat;
  isDefault?: boolean;
};

export type AudioTrack = {
  id: string;
  label: string;
  language: string;
  isDefault?: boolean;
};

export type TranscriptCue = {
  start: number;
  end: number;
  text: string;
};

export type Transcript = {
  label: string;
  language: string;
  cues: TranscriptCue[];
};

export type PlaybackOffer = {
  label: string;
  resolution: number | null;
  url: string;
  mime?: string | null;
  headers?: Record<string, string>;
  referer?: string | null;
  server: string | null;
  embed: boolean;
  subtitles: SubtitleTrack[];
  audioTracks?: AudioTrack[];
  transcript?: Transcript | null;
};

export function supportsCapability(
  entry: ProviderEntry,
  capability: Capability
): boolean {
  return entry.capabilities[capability] === true;
}

/** Capabilities in display order, with unsupported features omitted. */
export function visibleCapabilities(entry: ProviderEntry): Capability[] {
  return CAPABILITIES.filter((capability) => supportsCapability(entry, capability));
}

export function findProvider(
  entries: readonly ProviderEntry[],
  id: string
): ProviderEntry | undefined {
  return entries.find((entry) => entry.id === id);
}

export type ProviderHealthStatus = "unknown" | "healthy" | "degraded" | "unavailable";

export type ProviderHealth = {
  id: string;
  name: string;
  status: ProviderHealthStatus;
  consecutiveFailures: number;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
  lastError: string | null;
  circuitOpenUntil: number | null;
};
