import { describe, expect, it } from "vitest";
import { isAllowedMediaHost, MEDIA_HOST_ALLOWLIST } from "./media-hosts";

describe("media host allowlist", () => {
  it("allows each configured provider host and its subdomains", () => {
    for (const host of MEDIA_HOST_ALLOWLIST) {
      expect(isAllowedMediaHost(host)).toBe(true);
      expect(isAllowedMediaHost(`cdn.${host}`)).toBe(true);
    }
    expect(isAllowedMediaHost("cno.to")).toBe(true);
    expect(isAllowedMediaHost("v.lumenbox.top")).toBe(true);
  });

  it("rejects lookalike and unlisted hosts", () => {
    expect(isAllowedMediaHost("cno.to.evil.example")).toBe(false);
    expect(isAllowedMediaHost("evilcno.to")).toBe(false);
    expect(isAllowedMediaHost("lumenbox.top.evil.example")).toBe(false);
  });
});
