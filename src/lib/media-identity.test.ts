import { describe, expect, it } from "vitest";
import { mediaIdentityFromUrl } from "./media-identity";

describe("mediaIdentityFromUrl", () => {
  it("maps CNo work and episode URLs to the cno provider", () => {
    expect(mediaIdentityFromUrl("https://cno.to/movie/969681")).toEqual({
      providerId: "cno",
      mediaId: "cno:movie:969681",
    });
    expect(mediaIdentityFromUrl("https://cno.to/tv/2287")).toEqual({
      providerId: "cno",
      mediaId: "cno:tv:2287",
    });
    expect(mediaIdentityFromUrl("https://cno.to/tv/2287/2/5")).toEqual({
      providerId: "cno",
      mediaId: "cno:tv:2287",
      playbackItemId: "cno:tv:2287:season:2:episode:5",
    });
    expect(mediaIdentityFromUrl("https://cno.to.example/movie/1").providerId).toBe("legacy");
  });
});
