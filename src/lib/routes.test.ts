import { describe, expect, it } from "vitest";
import { animeSlugFromUrl, parseRoute, serializeRoute } from "./routes";

describe("parseRoute", () => {
  it.each([
    ["/", { kind: "home" }],
    ["/home", { kind: "home" }],
    ["/history", { kind: "history" }],
    ["/watchlist", { kind: "watchlist" }],
    ["/schedule", { kind: "schedule" }],
    ["/favorites", { kind: "favorites" }],
    ["/settings", { kind: "settings" }],
    ["/search?q=one+piece", { kind: "search", query: "one piece" }],
    ["/browse", { kind: "browse", page: 1 }],
    ["/browse?page=12", { kind: "browse", page: 12 }],
    ["/browse?genre=action&page=3", { kind: "browse", page: 3, genre: "action" }],
    ["/browse?type=tv", { kind: "browse", page: 1, catalogType: "tv" }],
    ["/anime/one-piece", {
      kind: "anime",
      url: "https://anime3rb.com/titles/one-piece",
    }],
    ["/watch/one-piece/24", {
      kind: "watch",
      url: "https://anime3rb.com/titles/one-piece",
      number: 24,
    }],
    ["/watch/one-piece/1?season=2", {
      kind: "watch",
      url: "https://anime3rb.com/titles/one-piece",
      number: 1,
      seasonNumber: 2,
    }],
    ["/movie/movie-example/watch", {
      kind: "watch-media",
      url: "https://anime3rb.com/titles/movie-example",
      mediaId: "anime3rb:movie-example",
    }],
    ["http://localhost:1420/search?q=dev", { kind: "search", query: "dev" }],
    ["tauri://localhost/anime/one-piece", {
      kind: "anime",
      url: "https://anime3rb.com/titles/one-piece",
    }],
    ["https://anime3rb.com/titles/One-Piece", {
      kind: "anime",
      url: "https://anime3rb.com/titles/one-piece",
    }],
    ["https://www.anime3rb.com/episode/one-piece/24", {
      kind: "watch",
      url: "https://anime3rb.com/titles/one-piece",
      number: 24,
    }],
    ["anime3rb://anime/one-piece", {
      kind: "anime",
      url: "https://anime3rb.com/titles/one-piece",
    }],
    ["anime3rb://watch/one-piece/24", {
      kind: "watch",
      url: "https://anime3rb.com/titles/one-piece",
      number: 24,
    }],
    ["anime3rb://search?q=one+piece", { kind: "search", query: "one piece" }],
    ["anime3rb://browse?page=12", { kind: "browse", page: 12 }],
    ["anime3rb://watchlist", { kind: "watchlist" }],
    ["anime3rb://schedule", { kind: "schedule" }],
    ["anime3rb://favorites", { kind: "favorites" }],
  ] as const)("parses %s", (input, expected) => {
    expect(parseRoute(input)).toEqual(expected);
  });

  it.each([
    "/not-a-route",
    "/anime/",
    "/anime/has%2Fslash",
    "/watch/one-piece/0",
    "/watch/one-piece/4294967296",
    "/watch/one-piece/episode-2",
    "/watch/one-piece/1?season=0",
    "/watch/one-piece/1?season=2&season=3",
    "/browse?page=0",
    "/browse?page=-1",
    "/browse?page=10001",
    "/browse?page=1&page=2",
    "/browse?genre=action&type=tv",
    "/browse?type=unknown",
    "/browse?genre=invalid%2Fgenre",
    "/browse?year=2024",
    "/browse?status=airing",
    "/watch/one-piece/1?season=0",
    "/watch/one-piece/1?season=2&season=3",
    "/search",
    "/search?q=",
    "/search?q=first&q=second",
    "/search?q=hello&unexpected=value",
    "/settings?unexpected=value",
    "/schedule?unexpected=value",
    "/favorites?unexpected=value",
    "https://example.com/anime/one-piece",
    "https://notanime3rb.com/titles/one-piece",
    "http://anime3rb.com/titles/one-piece",
    "https://anime3rb.com:8443/titles/one-piece",
    "https://anime3rb.com/titles/one-piece?redirect=https://example.com",
    "anime3rb://watch/one-piece/not-a-number",
    "anime3rb://unknown/one-piece",
  ])("rejects invalid or unsupported route %s", (input) => {
    expect(parseRoute(input).kind).toBe("not-found");
  });

  it("rejects search text beyond the configured limit", () => {
    expect(parseRoute("/search?q=" + "a".repeat(201)).kind).toBe("not-found");
  });

  it("rejects browser fragments instead of silently dropping route state", () => {
    expect(parseRoute("/anime/one-piece#episode-2").kind).toBe("not-found");
  });
});

describe("serializeRoute", () => {
  it.each([
    [{ kind: "home" }, "/"],
    [{ kind: "settings" }, "/settings"],
    [{ kind: "history" }, "/history"],
    [{ kind: "watchlist" }, "/watchlist"],
    [{ kind: "schedule" }, "/schedule"],
    [{ kind: "favorites" }, "/favorites"],
    [{ kind: "search", query: "one piece" }, "/search?q=one+piece"],
    [{ kind: "browse", page: 1 }, "/browse"],
    [{ kind: "browse", page: 12 }, "/browse?page=12"],
    [{ kind: "browse", page: 1, genre: "action" }, "/browse?genre=action"],
    [{ kind: "browse", page: 2, catalogType: "tv" }, "/browse?page=2&type=tv"],
    [{ kind: "anime", url: "https://anime3rb.com/titles/one-piece" }, "/anime/one-piece"],
    [{
      kind: "watch",
      url: "https://anime3rb.com/titles/one-piece",
      number: 24,
    }, "/watch/one-piece/24"],
    [{
      kind: "watch",
      url: "https://anime3rb.com/titles/one-piece",
      number: 1,
      seasonNumber: 2,
    }, "/watch/one-piece/1?season=2"],
    [{
      kind: "watch-media",
      url: "https://anime3rb.com/titles/movie-example",
      mediaId: "anime3rb:movie-example",
    }, "/movie/movie-example/watch"],
  ] as const)("serializes %j", (route, expected) => {
    expect(serializeRoute(route)).toBe(expected);
  });

  it("does not serialize invalid identifiers or route values", () => {
    expect(serializeRoute({ kind: "anime", url: "https://example.com/titles/one-piece" })).toBeNull();
    expect(serializeRoute({
      kind: "watch",
      url: "https://anime3rb.com/titles/one-piece",
      number: 0,
    })).toBeNull();
    expect(serializeRoute({ kind: "browse", page: 10_001 })).toBeNull();
    expect(serializeRoute({ kind: "browse", page: 1, catalogType: "unknown" })).toBeNull();
    expect(serializeRoute({ kind: "browse", page: 1, genre: "action", catalogType: "tv" })).toBeNull();
    expect(serializeRoute({ kind: "search", query: " " })).toBeNull();
    expect(serializeRoute({
      kind: "watch-media",
      url: "https://anime3rb.com/titles/movie-example",
      mediaId: "other-provider:movie-example",
    })).toBeNull();
    expect(serializeRoute({
      kind: "watch",
      url: "https://anime3rb.com/titles/one-piece",
      number: 1,
      seasonNumber: 0,
    })).toBeNull();
    expect(serializeRoute({ kind: "not-found", path: "/invalid" })).toBeNull();
  });
});

describe("animeSlugFromUrl", () => {
  it("accepts only canonical Anime3rb title URLs", () => {
    expect(animeSlugFromUrl("https://www.anime3rb.com/titles/One-Piece")).toBe("one-piece");
    expect(animeSlugFromUrl("https://anime3rb.com/episode/one-piece/24")).toBeNull();
    expect(animeSlugFromUrl("https://example.com/titles/one-piece")).toBeNull();
    expect(animeSlugFromUrl("https://anime3rb.com/titles/one-piece?next=other")).toBeNull();
  });
});
