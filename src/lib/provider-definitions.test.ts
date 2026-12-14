import { describe, expect, it } from "vitest";
import { PROVIDER_DEFINITIONS, providerDefinition, providerIdentityFromUrl } from "./provider-definitions";

/** One canonical title URL per provider; every provider must have one. */
const SAMPLE_TITLE_URLS: Record<string, string> = {
  anime3rb: "https://anime3rb.com/titles/one-piece",
  cno: "https://cno.to/movie/550",
  topcinema: "https://topcineema.com/series/fringe/",
};

describe("provider definitions", () => {
  it("have unique ids and never share a host", () => {
    const ids = PROVIDER_DEFINITIONS.map((definition) => definition.id);
    expect(new Set(ids).size).toBe(ids.length);
    const hosts = PROVIDER_DEFINITIONS.flatMap((definition) => definition.hosts);
    expect(new Set(hosts).size).toBe(hosts.length);
  });

  it.each(PROVIDER_DEFINITIONS.map((definition) => definition.id))(
    "%s round-trips a title URL through its work id",
    (id) => {
      const sample = SAMPLE_TITLE_URLS[id];
      expect(sample, `add a sample title URL for ${id}`).toBeDefined();
      const identity = providerIdentityFromUrl(new URL(sample));
      expect(identity?.providerId).toBe(id);
      const url = providerDefinition(id)!.urlFromMediaId(identity!.mediaId);
      expect(url).not.toBeNull();
      expect(providerIdentityFromUrl(new URL(url!))?.mediaId).toBe(identity!.mediaId);
    },
  );

  it("ignore look-alike hosts, other ports and credentials", () => {
    for (const value of [
      "http://cno.to/movie/550",
      "https://cno.to:8443/movie/550",
      "https://user@cno.to/movie/550",
      "https://evil-cno.to/movie/550",
      "https://cno.to.evil.test/movie/550",
    ]) {
      expect(providerIdentityFromUrl(new URL(value)), value).toBeNull();
    }
  });

  it("refuse work ids from another provider", () => {
    expect(providerDefinition("cno")!.urlFromMediaId("topcinema:abc")).toBeNull();
    expect(providerDefinition("topcinema")!.urlFromMediaId("cno:movie:1")).toBeNull();
    expect(providerDefinition("missing")).toBeUndefined();
  });
});
