import { getAccountStorage } from "./accounts";
import type { Source } from "./api";
import { preferredSourceOrder } from "./source-quality";

export const ANIME3RB_PROVIDER_ID = "anime3rb";
export type PlaybackServerOption = {
  key: string; providerId: string; serverId: string; displayName: string; sourceIndices: number[];
};
type ServerIdentity = Pick<PlaybackServerOption, "key" | "providerId" | "serverId" | "displayName">;
type PreferenceStorage = Pick<Storage, "getItem" | "setItem">;
const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

function normalizedProviderId(value: unknown, fallback: string): string | null {
  const candidate = typeof value === "string" && value.trim() ? value.trim() : fallback.trim();
  return PROVIDER_ID_PATTERN.test(candidate) ? candidate.toLowerCase() : null;
}
function sourceHost(source: Source): string | null {
  try {
    const url = new URL(source.src);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    return url.host.toLowerCase();
  } catch { return null; }
}
function safeServerText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, maxLength);
}
export function playbackServerIdentity(source: Source, fallbackProviderId = ANIME3RB_PROVIDER_ID): ServerIdentity | null {
  const host = sourceHost(source);
  const providerId = normalizedProviderId(source.providerId, fallbackProviderId);
  const serverId = safeServerText(source.serverId, 160).toLowerCase() || host || "";
  if (!providerId || !serverId) return null;
  const displayName = safeServerText(source.serverName, 120) || host || serverId;
  return { providerId, serverId, displayName, key: JSON.stringify([providerId, serverId]) };
}
export function playbackServersForSources(sources: readonly Source[], fallbackProviderId = ANIME3RB_PROVIDER_ID): PlaybackServerOption[] {
  const servers = new Map<string, PlaybackServerOption>();
  sources.forEach((source,index) => {
    if (source.premium) return;
    const identity=playbackServerIdentity(source,fallbackProviderId);
    if (!identity) return;
    const existing=servers.get(identity.key);
    if (existing) existing.sourceIndices.push(index);
    else servers.set(identity.key,{...identity,sourceIndices:[index]});
  });
  return Array.from(servers.values());
}
/** Keep the chosen server first, then apply the platform's normal quality order. */
export function preferredSourceOrderForServer(sources: readonly Source[], preferredServerId: string | null, isAndroid: boolean, providerId = ANIME3RB_PROVIDER_ID): number[] {
  const qualityOrder=preferredSourceOrder(sources,isAndroid);
  const preferred=safeServerText(preferredServerId,160).toLowerCase();
  if (!preferred) return qualityOrder;
  const isSelected=(index:number) => {
    const identity=playbackServerIdentity(sources[index],providerId);
    return identity?.providerId===providerId.toLowerCase() && identity.serverId===preferred;
  };
  return [...qualityOrder.filter(isSelected),...qualityOrder.filter(index=>!isSelected(index))];
}
export function preferredSourceIndexForServer(sources: readonly Source[], server: Pick<PlaybackServerOption,"providerId"|"serverId"|"sourceIndices">, isAndroid: boolean): number {
  const order=preferredSourceOrderForServer(sources,server.serverId,isAndroid,server.providerId);
  return order.find(index=>server.sourceIndices.includes(index)) ?? -1;
}
export function playbackServerPreferenceKey(providerId:string,contentId:string):string {
  const normalizedProvider=normalizedProviderId(providerId,"");
  let identity=contentId.trim();
  try {
    const url=new URL(identity);
    identity=(url.protocol==="https:" || url.protocol==="http:") ? url.origin+url.pathname.replace(/\/+$/,"") : identity.split(/[?#]/,1)[0];
  } catch { identity=identity.split(/[?#]/,1)[0]; }
  return `a3:playback-server:${encodeURIComponent(normalizedProvider??providerId.trim().toLowerCase())}:${encodeURIComponent(identity)}`;
}
function availableStorage():PreferenceStorage|null { try{return typeof localStorage==="undefined"?null:getAccountStorage();}catch{return null;} }
export function readPreferredPlaybackServer(providerId:string,contentId:string,storage:PreferenceStorage|null=availableStorage()):string|null {
  if(!storage||!providerId.trim()||!contentId.trim()) return null;
  try { return safeServerText(storage.getItem(playbackServerPreferenceKey(providerId,contentId)),160).toLowerCase()||null; } catch{return null;}
}
export function writePreferredPlaybackServer(providerId:string,contentId:string,serverId:string,storage:PreferenceStorage|null=availableStorage()):void {
  const id=safeServerText(serverId,160).toLowerCase();
  if(!storage||!providerId.trim()||!contentId.trim()||!id) return;
  try{storage.setItem(playbackServerPreferenceKey(providerId,contentId),id);}catch{/* Restricted WebViews can disable storage. */}
}
