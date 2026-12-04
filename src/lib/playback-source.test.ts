import { describe, expect, it } from "vitest";
import {
  buildHlsRequest,
  classifyPlaybackSource,
  filterPlaybackRequestHeaders,
  hasPlaybackRequestOverrides,
} from "./playback-source";

describe("playback source classification", () => {
  it("recognizes HLS from MIME metadata and signed playlist URLs", () => {
    expect(classifyPlaybackSource({ src: "https://cdn.vid3rb.com/stream", mime: "application/vnd.apple.mpegurl" })).toBe("hls");
    expect(classifyPlaybackSource({ src: "https://cdn.vid3rb.com/playlist.M3U8?token=abc", mime: null })).toBe("hls");
  });

  it("identifies DASH and Matroska so unsupported containers get an explicit message", () => {
    expect(classifyPlaybackSource({ src: "https://cdn.vid3rb.com/manifest", mime: "application/dash+xml" })).toBe("dash");
    expect(classifyPlaybackSource({ src: "https://cdn.vid3rb.com/movie.mkv", mime: null })).toBe("matroska");
  });

  it("keeps browser-supported direct media on the native path", () => {
    expect(classifyPlaybackSource({ src: "https://cdn.vid3rb.com/movie.mp4", mime: "video/mp4" })).toBe("native");
  });
});

describe("per-source HLS request configuration", () => {
  it("accepts only explicitly supported header names and rejects control characters", () => {
    expect(filterPlaybackRequestHeaders({
      Accept: "application/vnd.apple.mpegurl",
      Authorization: "Bearer token",
      "X-Requested-With": "XMLHttpRequest",
      Host: "attacker.example",
      Cookie: "session=secret",
      "X-Injected": "not-allowed",
      "Accept-Language": "en\r\nHost: attacker.example",
    })).toEqual({
      accept: "application/vnd.apple.mpegurl",
      authorization: "Bearer token",
      "x-requested-with": "XMLHttpRequest",
    });
  });

  it("preserves hls.js request headers while applying allowlisted source headers and a safe HTTPS referer", () => {
    const request = buildHlsRequest(
      "https://cdn.vid3rb.com/segment.ts",
      { method: "GET", headers: { Range: "bytes=0-99", Accept: "*/*" } },
      {
        src: "https://cdn.vid3rb.com/stream.m3u8",
        mime: "application/vnd.apple.mpegurl",
        headers: { Authorization: "Bearer token", Host: "evil.example" },
        referer: "https://anime3rb.com/watch",
      },
    );

    expect(request.headers.get("range")).toBe("bytes=0-99");
    expect(request.headers.get("authorization")).toBe("Bearer token");
    expect(request.headers.get("host")).toBeNull();
    expect(request.referrer).toBe("https://anime3rb.com/watch");
    expect(request.referrerPolicy).toBe("unsafe-url");
  });

  it("blocks unsafe child resources and does not leak authorization across hosts", () => {
    const source = {
      src: "https://cdn.vid3rb.com/master.m3u8",
      mime: "application/vnd.apple.mpegurl",
      headers: { Authorization: "Bearer secret" },
      referer: null,
    };
    const crossOriginRequest = buildHlsRequest("https://segments.vid3rb.com/segment.ts", {}, source);
    expect(crossOriginRequest.headers.get("authorization")).toBeNull();
    expect(() => buildHlsRequest("https://127.0.0.1/private.ts", {}, source)).toThrow(/Blocked/);
    expect(() => buildHlsRequest("http://cdn.vid3rb.com/segment.ts", {}, source)).toThrow(/Blocked/);
  });

  it("rejects child resources outside the media host allowlist", () => {
    const source = {
      src: "https://cdn.vid3rb.com/master.m3u8",
      mime: "application/vnd.apple.mpegurl",
      headers: {},
      referer: null,
    };
    expect(() => buildHlsRequest("https://cdn.evil.example/segment.ts", {}, source)).toThrow(/Blocked/);
    expect(() => buildHlsRequest("https://vid3rb.com.evil.example/segment.ts", {}, source)).toThrow(/Blocked/);
    expect(() => buildHlsRequest("https://cdn.vid3rb.com/segment.ts", {}, source)).not.toThrow();
  });

  it("does not treat invalid source metadata as an override", () => {
    expect(hasPlaybackRequestOverrides({
      src: "https://cdn.vid3rb.com/video.mp4",
      mime: "video/mp4",
      headers: { Host: "attacker.example", Cookie: "session=secret" },
      referer: "http://localhost/private",
    })).toBe(false);
  });
});
