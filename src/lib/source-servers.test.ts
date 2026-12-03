import { beforeEach, describe, expect, it } from "vitest";
import type { Source } from "./api";
import {
  ANIME3RB_PROVIDER_ID,
  playbackServerPreferenceKey,
  playbackServerIdentity,
  playbackServersForSources,
  preferredSourceIndexForServer,
  preferredSourceOrderForServer,
  readPreferredPlaybackServer,
  writePreferredPlaybackServer,
} from "./source-servers";

const offer = (
  serverId: string,
  label: string,
  res: number | null,
  path: string,
): Source => ({
  providerId: ANIME3RB_PROVIDER_ID,
  serverId,
  serverName: serverId,
  label,
  res,
  premium: false,
  src: `https://${serverId}/${path}.mp4`,
});

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

describe("playback server identity and selection", () => {
  const sources = [
    offer("cdn-a.example", "1080p", 1080, "one-1080"),
    offer("cdn-b.example", "720p", 720, "one-720"),
    offer("cdn-b.example", "Auto", null, "one-auto"),
    offer("cdn-c.example", "720p", 720, "one-other-720"),
  ];

  it("keeps same-quality offers from different servers distinct", () => {
    const servers = playbackServersForSources(sources);
    expect(servers.map(({ serverId, sourceIndices }) => [serverId, sourceIndices])).toEqual([
      ["cdn-a.example", [0]],
      ["cdn-b.example", [1, 2]],
      ["cdn-c.example", [3]],
    ]);
  });

  it("orders every offer from the chosen server before quality fallback on other servers", () => {
    expect(preferredSourceOrderForServer(sources, "cdn-b.example", false)).toEqual([1, 2, 0, 3]);
    expect(preferredSourceIndexForServer(sources, playbackServersForSources(sources)[1], false)).toBe(1);
  });

  it("supports a server whose qualities are all unknown", () => {
    const unknown = [
      offer("auto-a.example", "Unknown quality", null, "first"),
      offer("auto-b.example", "Unknown quality", null, "second"),
    ];
    expect(playbackServersForSources(unknown)).toHaveLength(2);
    expect(preferredSourceOrderForServer(unknown, "auto-b.example", false)).toEqual([1, 0]);
    expect(playbackServerIdentity(unknown[1])?.serverId).toBe("auto-b.example");
  });

  it("falls back to a validated HTTPS host for older source payloads without server metadata", () => {
    const oldSource: Source = {
      label: "720p", res: 720, premium: false, src: "https://legacy.example/video.mp4",
    };
    expect(playbackServerIdentity(oldSource)?.serverId).toBe("legacy.example");
    expect(playbackServersForSources([oldSource])[0].displayName).toBe("legacy.example");
  });
});

describe("playback server preference persistence", () => {
  let storage: MemoryStorage;
  const contentId = "https://anime3rb.com/titles/example?campaign=ignored#section";

  beforeEach(() => {
    storage = new MemoryStorage();
  });

  it("persists one server per provider and content across episode URLs", () => {
    writePreferredPlaybackServer(ANIME3RB_PROVIDER_ID, contentId, "CDN-B.EXAMPLE", storage);
    expect(readPreferredPlaybackServer(ANIME3RB_PROVIDER_ID, "https://anime3rb.com/titles/example", storage))
      .toBe("cdn-b.example");
    expect(readPreferredPlaybackServer("other-provider", contentId, storage)).toBeNull();
    expect(readPreferredPlaybackServer(ANIME3RB_PROVIDER_ID, "https://anime3rb.com/titles/other", storage)).toBeNull();
  });

  it("excludes query strings and fragments from the preference key", () => {
    expect(playbackServerPreferenceKey(ANIME3RB_PROVIDER_ID, contentId))
      .toBe(playbackServerPreferenceKey(ANIME3RB_PROVIDER_ID, "https://anime3rb.com/titles/example"));
  });

  it("does not throw when browser storage is unavailable", () => {
    writePreferredPlaybackServer(ANIME3RB_PROVIDER_ID, contentId, "cdn-a.example", null);
    expect(readPreferredPlaybackServer(ANIME3RB_PROVIDER_ID, contentId, null)).toBeNull();
  });
});
