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

describe("TopCinema identity", () => {
  it("names TopCinema posts and series like the Rust adapter", async () => {
    const { providerIdFromUrl } = await import("./media-identity");
    const { providerUrlFromMediaId } = await import("./routes");
    const movie = "https://topcineema.com/%d9%81%d9%8a%d9%84%d9%85-toy-story-2014/";
    expect(mediaIdentityFromUrl(movie)).toEqual({
      providerId: "topcinema",
      mediaId: "topcinema:%d9%81%d9%8a%d9%84%d9%85-toy-story-2014",
    });
    expect(mediaIdentityFromUrl("https://topcineema.com/series/death-inc/").mediaId)
      .toBe("topcinema:series:death-inc");
    expect(providerUrlFromMediaId("topcinema", "topcinema:series:death-inc"))
      .toBe("https://topcineema.com/series/death-inc/");
    expect(providerUrlFromMediaId("topcinema", "topcinema:%d9%81%d9%8a%d9%84%d9%85-toy-story-2014"))
      .toBe(movie);
    expect(providerIdFromUrl(movie)).toBe("topcinema");
    expect(providerIdFromUrl("https://cno.to/movie/1")).toBe("cno");
    expect(providerIdFromUrl("https://topcineema.com/movies/")).toBeNull();
    expect(providerIdFromUrl("https://evil.example/x/")).toBeNull();
  });
});
