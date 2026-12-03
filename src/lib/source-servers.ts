import type { Source } from "./api";
import { preferredSourceOrder } from "./source-quality";

export const ANIME3RB_PROVIDER_ID = "anime3rb";

export type PlaybackServerOption = {
  key: string;
  providerId: string;
  serverId: string;
  displayName: string;
  sourceIndices: number[];
};

type ServerIdentity = Pick<PlaybackServerOption, "key" | "providerId" | "serverId" | "displayName">;
type PreferenceStorage = Pick<Storage, "getItem" | "setItem">;

function sourceHost(source: Source): string | null {
  try {
    const url = new URL(source.src);
    if (url.protocol !== "https:" || !url.hostname) return null;
    return url.host.toLowerCase();
  } catch {
    return null;
  }
}

export function playbackServerIdentity(
  source: Source,
  fallbackProviderId = ANIME3RB_PROVIDER_ID,
): ServerIdentity | null {
  const host = sourceHost(source);
  const providerId = typeof source.providerId === "string" && source.providerId.trim()
    ? source.providerId.trim()
    : fallbackProviderId;
  const serverId = typeof source.serverId === "string" && source.serverId.trim()
    ? source.serverId.trim().toLowerCase()
    : host;
  if (!providerId || !serverId) return null;

  const displayName = typeof source.serverName === "string" && source.serverName.trim()
    ? source.serverName.trim()
    : host ?? serverId;
  return {
    providerId,
    serverId,
    displayName,
    key: `${providerId.toLowerCase()}::${serverId.toLowerCase()}`,
  };
}

export function playbackServersForSources(
  sources: readonly Source[],
  fallbackProviderId = ANIME3RB_PROVIDER_ID,
): PlaybackServerOption[] {
  const servers = new Map<string, PlaybackServerOption>();
  sources.forEach((source, index) => {
    if (source.premium) return;
    const identity = playbackServerIdentity(source, fallbackProviderId);
    if (!identity) return;
    const existing = servers.get(identity.key);
    if (existing) existing.sourceIndices.push(index);
    else servers.set(identity.key, { ...identity, sourceIndices: [index] });
  });
  return Array.from(servers.values());
}

export function preferredSourceOrderForServer(
  sources: readonly Source[],
  preferredServerId: string | null,
  isAndroid: boolean,
  providerId = ANIME3RB_PROVIDER_ID,
): number[] {
  const qualityOrder = preferredSourceOrder(sources, isAndroid);
  if (!preferredServerId) return qualityOrder;

  const preferred = preferredServerId.trim().toLowerCase();
  if (!preferred) return qualityOrder;
  const isPreferredServer = (index: number) => {
    const identity = playbackServerIdentity(sources[index], providerId);
    return identity?.providerId.toLowerCase() === providerId.toLowerCase()
      && identity.serverId.toLowerCase() === preferred;
  };
  return [
    ...qualityOrder.filter(isPreferredServer),
    ...qualityOrder.filter((index) => !isPreferredServer(index)),
  ];
}

export function preferredSourceIndexForServer(
  sources: readonly Source[],
  server: Pick<PlaybackServerOption, "providerId" | "serverId" | "sourceIndices">,
  isAndroid: boolean,
): number {
  const order = preferredSourceOrderForServer(sources, server.serverId, isAndroid, server.providerId);
  return order.find((index) => server.sourceIndices.includes(index)) ?? server.sourceIndices[0] ?? -1;
}

export function playbackServerPreferenceKey(providerId: string, contentId: string): string {
  let contentIdentity = contentId.trim();
  try {
    const url = new URL(contentIdentity);
    contentIdentity = url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    contentIdentity = contentIdentity.split(/[?#]/, 1)[0];
  }
  return `a3:playback-server:${encodeURIComponent(providerId.trim().toLowerCase())}:${encodeURIComponent(contentIdentity)}`;
}

function availableStorage(): PreferenceStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readPreferredPlaybackServer(
  providerId: string,
  contentId: string,
  storage: PreferenceStorage | null = availableStorage(),
): string | null {
  if (!storage || !providerId.trim() || !contentId.trim()) return null;
  try {
    const value = storage.getItem(playbackServerPreferenceKey(providerId, contentId));
    return typeof value === "string" && value.trim() ? value.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

export function writePreferredPlaybackServer(
  providerId: string,
  contentId: string,
  serverId: string,
  storage: PreferenceStorage | null = availableStorage(),
): void {
  if (!storage || !providerId.trim() || !contentId.trim() || !serverId.trim()) return;
  try {
    storage.setItem(
      playbackServerPreferenceKey(providerId, contentId),
      serverId.trim().toLowerCase(),
    );
  } catch {
    // Storage may be unavailable in restricted WebView contexts.
  }
}
