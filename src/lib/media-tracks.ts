export type TrackPreferenceKind = "subtitle" | "audio";

export type TrackPreferences = {
  subtitle: string | null;
  audio: string | null;
};

export type StoredTrackPreferences = Record<string, TrackPreferences>;

export type TrackChoiceLike = {
  id: string;
  language?: string | null;
  isDefault?: boolean;
};

export type TranscriptCue = {
  start: number;
  end: number;
  text: string;
};

import { getAccountStorage } from "./accounts";

const STORAGE_KEY = "a3:track-preferences";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validPreference(value: unknown): value is string | null {
  return value === null || (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 512 &&
    !value.includes("\u0000")
  );
}

/** Preferences are keyed by provider id so one catalogue cannot override another. */
export function readTrackPreferences(providerId: string): TrackPreferences {
  const fallback: TrackPreferences = { subtitle: null, audio: null };
  try {
    const serialized = getAccountStorage().getItem(STORAGE_KEY);
    if (!serialized) return fallback;
    const parsed: unknown = JSON.parse(serialized);
    if (!isRecord(parsed) || !isRecord(parsed[providerId])) return fallback;
    const entry = parsed[providerId];
    return {
      subtitle: validPreference(entry.subtitle) ? entry.subtitle : null,
      audio: validPreference(entry.audio) ? entry.audio : null,
    };
  } catch {
    return fallback;
  }
}

export function writeTrackPreference(
  providerId: string,
  kind: TrackPreferenceKind,
  trackId: string | null,
): void {
  if (!providerId || providerId.length > 128 || !validPreference(trackId)) return;
  try {
    const serialized = getAccountStorage().getItem(STORAGE_KEY);
    const parsed: unknown = serialized ? JSON.parse(serialized) : {};
    const root: Record<string, unknown> = isRecord(parsed) ? parsed : {};
    const existing = isRecord(root[providerId]) ? root[providerId] : {};
    root[providerId] = { ...existing, [kind]: trackId };
    getAccountStorage().setItem(STORAGE_KEY, JSON.stringify(root));
  } catch {
    // Storage can be disabled or full; track selection must still work in memory.
  }
}

/** Read all provider-specific track selections for the active profile. */
export function readAllTrackPreferences(): StoredTrackPreferences {
  try {
    const serialized = getAccountStorage().getItem(STORAGE_KEY);
    if (!serialized) return {};
    const parsed: unknown = JSON.parse(serialized);
    if (!isRecord(parsed)) return {};
    const result: StoredTrackPreferences = {};
    for (const [providerId, value] of Object.entries(parsed)) {
      if (!providerId || providerId.length > 128 || !isRecord(value)) continue;
      result[providerId] = {
        subtitle: validPreference(value.subtitle) ? value.subtitle : null,
        audio: validPreference(value.audio) ? value.audio : null,
      };
    }
    return result;
  } catch {
    return {};
  }
}

/** Replace the complete profile-scoped provider track selection snapshot. */
export function replaceTrackPreferences(preferences: StoredTrackPreferences): void {
  getAccountStorage().setItem(STORAGE_KEY, JSON.stringify(preferences));
}

/**
 * Resolve a remembered selection first, then an explicit provider default,
 * then the browser's preferred language, and finally the first available track.
 * The "off" sentinel is reserved for an explicit user choice.
 */
export function chooseTrackId<T extends TrackChoiceLike>(
  tracks: readonly T[],
  savedId: string | null,
  preferredLanguages: readonly string[] = [],
): string | null {
  if (savedId === "off") return null;
  if (savedId) {
    const saved = tracks.find((track) => track.id === savedId);
    if (saved) return saved.id;
  }

  const providerDefault = tracks.find((track) => track.isDefault);
  if (providerDefault) return providerDefault.id;

  const normalizedLanguages = preferredLanguages
    .map((language) => language.trim().toLowerCase().replace("_", "-"))
    .filter(Boolean);
  for (const language of normalizedLanguages) {
    const match = tracks.find((track) => {
      const candidate = (track.language ?? "").trim().toLowerCase().replace("_", "-");
      return candidate === language || candidate.split("-")[0] === language.split("-")[0];
    });
    if (match) return match.id;
  }

  return tracks[0]?.id ?? null;
}

function timestampToSeconds(value: string): number | null {
  const parts = value.split(":");
  if (parts.length !== 2 && parts.length !== 3) return null;
  const seconds = Number(parts.pop());
  const minutes = Number(parts.pop());
  const hours = parts.length ? Number(parts.pop()) : 0;
  if (![hours, minutes, seconds].every(Number.isFinite)) return null;
  if (hours < 0 || minutes < 0 || minutes >= 60 || seconds < 0 || seconds >= 60) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

/** Parse subtitle text into plain transcript cues. This is separate from thumbnail VTT parsing. */
export function parseTranscriptVtt(input: string): TranscriptCue[] {
  const normalized = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const blocks = normalized.split(/\n\s*\n/);
  const timestamp = /^((?:\d{2}:)?\d{2}:\d{2}\.\d{3})\s*-->\s*((?:\d{2}:)?\d{2}:\d{2}\.\d{3})(?:\s+.*)?$/;
  const cues: TranscriptCue[] = [];

  for (const block of blocks) {
    const lines = block.split("\n");
    if (lines[0]?.trim().startsWith("NOTE")) continue;
    const index = lines.findIndex((line) => timestamp.test(line.trim()));
    if (index < 0) continue;
    const match = lines[index].trim().match(timestamp);
    if (!match) continue;
    const start = timestampToSeconds(match[1]);
    const end = timestampToSeconds(match[2]);
    const text = lines.slice(index + 1)
      .join("\n")
      .replace(/<[^>]*>/g, "")
      .trim();
    if (start === null || end === null || end <= start || !text || text.length > 4000) continue;
    cues.push({ start, end, text });
    if (cues.length >= 20_000) break;
  }

  return cues.sort((left, right) => left.start - right.start);
}
