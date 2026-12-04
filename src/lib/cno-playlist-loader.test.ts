import { describe, expect, it } from "vitest";
import { isCnoPlaylistUrl } from "./cno-playlist-loader";

describe("isCnoPlaylistUrl", () => {
  it("accepts CNo HTTPS playlists", () => {
    expect(isCnoPlaylistUrl("https://cno.to/api/s/21/movie/969681?v=3")).toBe(true);
    expect(isCnoPlaylistUrl("https://cno.to:443/api/s/21/tv/1399/1/1?v=3")).toBe(true);
  });

  it("rejects other origins and non-HTTPS URLs", () => {
    expect(isCnoPlaylistUrl("http://cno.to/api/s/21/movie/1")).toBe(false);
    expect(isCnoPlaylistUrl("https://cno.to.evil.example/api/s/21/movie/1")).toBe(false);
    expect(isCnoPlaylistUrl("https://evil.example/cno.to")).toBe(false);
    expect(isCnoPlaylistUrl("https://cno.to:8443/api/s/21/movie/1")).toBe(false);
    expect(isCnoPlaylistUrl("https://user:pass@cno.to/api/s/21/movie/1")).toBe(false);
    expect(isCnoPlaylistUrl("https://cno.to/api/s/21/movie/1#fragment")).toBe(false);
    expect(isCnoPlaylistUrl("not a url")).toBe(false);
  });
});
