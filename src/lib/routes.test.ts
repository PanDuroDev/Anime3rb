import { describe, expect, it } from "vitest";
import { animeSlugFromUrl, parseRoute, providerUrlFromMediaId, serializeRoute } from "./routes";

describe("parseRoute", () => {
  it.each([
    ["/", { kind: "home" }],
    ["/home", { kind: "home" }],
    ["/history", { kind: "history" }],
    ["/watchlist", { kind: "watchlist" }],
    ["/downloads", { kind: "downloads" }],
    ["/schedule", { kind: "schedule" }],
    ["/favorites", { kind: "favorites" }],
    ["/settings", { kind: "settings" }],
    ["/signin", { kind: "signin" }],
    ["/signin?account=dev-profile", { kind: "signin", accountId: "dev-profile" }],
    ["/signup", { kind: "signup" }],
    ["/profiles", { kind: "profiles" }],
    ["/account", { kind: "account" }],
    ["/search?q=one+piece", { kind: "search", query: "one piece" }],
    ["/search?q=one+piece&provider=akwam", { kind: "search", query: "one piece", provider: "akwam" }],
    ["/browse", { kind: "browse", page: 1 }],
    ["/browse?page=12", { kind: "browse", page: 12 }],
    ["/browse?genre=action&page=3", { kind: "browse", page: 3, genre: "action" }],
    ["/browse?genre=22", { kind: "browse", page: 1, genre: "22" }],
    ["/browse?genre=netflix%2Fnetflix-movies", { kind: "browse", page: 1, genre: "netflix/netflix-movies" }],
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
    ["kurogane://anime/one-piece", {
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
    ["anime3rb://movie/spirited-away/watch", {
      kind: "watch-media",
      url: "https://anime3rb.com/titles/spirited-away",
      mediaId: "anime3rb:spirited-away",
    }],
    ["/provider/anime3rb/anime/anime3rb%3Aone-piece", {
      kind: "provider-work",
      providerId: "anime3rb",
      mediaKind: "anime",
      mediaId: "anime3rb:one-piece",
    }],
    ["/provider/anime3rb/movie/anime3rb%3Aspirited-away", {
      kind: "provider-work",
      providerId: "anime3rb",
      mediaKind: "movie",
      mediaId: "anime3rb:spirited-away",
    }],
    ["/provider/anime3rb/series/anime3rb%3Aexample-series", {
      kind: "provider-work",
      providerId: "anime3rb",
      mediaKind: "series",
      mediaId: "anime3rb:example-series",
    }],
    ["/provider/anime3rb/episode/anime3rb%3Aone-piece/24?season=2", {
      kind: "provider-episode",
      providerId: "anime3rb",
      mediaId: "anime3rb:one-piece",
      number: 24,
      seasonNumber: 2,
    }],
    ["anime3rb://provider/anime3rb/anime/anime3rb%3Aone-piece", {
      kind: "provider-work",
      providerId: "anime3rb",
      mediaKind: "anime",
      mediaId: "anime3rb:one-piece",
    }],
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
    "/browse?genre=invalid%2F%2Fgenre",
    "/browse?genre=%2Fleading-slash",
    "/browse?genre=..%2Fparent",
    "/browse?year=2024",
    "/browse?status=airing",
    "/watch/one-piece/1?season=0",
    "/watch/one-piece/1?season=2&season=3",
    "/search",
    "/search?q=",
    "/search?q=first&q=second",
    "/search?q=naruto&provider=akwam&provider=arabseed",
    "/search?q=naruto&provider=..%2Fakwam",
    "/search?q=hello&unexpected=value",
    "/settings?unexpected=value",
    "/signin?email=person%40example.com",
    "/signin?account=bad%20id",
    "/signin?account=one&account=two",
    "/signup?password=secret",
    "/profiles?email=person%40example.com",
    "/schedule?unexpected=value",
    "/favorites?unexpected=value",
    "https://example.com/anime/one-piece",
    "https://notanime3rb.com/titles/one-piece",
    "http://anime3rb.com/titles/one-piece",
    "https://anime3rb.com:8443/titles/one-piece",
    "https://anime3rb.com/titles/one-piece?redirect=https://example.com",
    "anime3rb://watch/one-piece/not-a-number",
    "anime3rb://unknown/one-piece",
    "/provider/anime3rb/episode/anime3rb%3Aone-piece/0",
    "/provider/anime3rb/anime/",
    "/provider/anime3rb/movie/anime3rb%3Aone-piece?unexpected=1",
    "/provider/anime3rb/anime/anime3rb%3Aone%2Fpiece",
  ])("rejects invalid or unsupported route %s", (input) => {
    expect(parseRoute(input).kind).toBe("not-found");
  });

  it("preserves a valid route for a provider that is not registered", () => {
    const route = parseRoute("/provider/other-source/movie/other-source%3Afilm");
    expect(route).toEqual({
      kind: "provider-not-found",
      providerId: "other-source",
      path: "/provider/other-source/movie/other-source%3Afilm",
    });
    expect(serializeRoute(route)).toBe("/provider/other-source/movie/other-source%3Afilm");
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
    [{ kind: "signin" }, "/signin"],
    [{ kind: "signin", accountId: "dev-profile" }, "/signin?account=dev-profile"],
    [{ kind: "signup" }, "/signup"],
    [{ kind: "profiles" }, "/profiles"],
    [{ kind: "account" }, "/account"],
    [{ kind: "history" }, "/history"],
    [{ kind: "watchlist" }, "/watchlist"],
    [{ kind: "downloads" }, "/downloads"],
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
    [{
      kind: "provider-work",
      providerId: "anime3rb",
      mediaKind: "series",
      mediaId: "anime3rb:example-series",
    }, "/provider/anime3rb/series/anime3rb%3Aexample-series"],
    [{
      kind: "provider-episode",
      providerId: "anime3rb",
      mediaId: "anime3rb:one-piece",
      number: 24,
      seasonNumber: 2,
    }, "/provider/anime3rb/episode/anime3rb%3Aone-piece/24?season=2"],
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

describe("persisted Browse and Anime selections", () => {
  it("round-trips sort direction, including the provider default", () => {
    expect(parseRoute("/browse?page=3&sort=rate&ascending=true")).toEqual({
      kind: "browse", page: 3, sort: "rate", ascending: true,
    });
    expect(parseRoute("/browse?sort=rate&ascending=false")).toEqual({
      kind: "browse", page: 1, sort: "rate", ascending: false,
    });
    expect(parseRoute("/browse?ascending=default")).toEqual({
      kind: "browse", page: 1, ascending: null,
    });
    expect(serializeRoute({ kind: "browse", page: 3, sort: "rate", ascending: true }))
      .toBe("/browse?page=3&sort=rate&ascending=true");
    expect(serializeRoute({ kind: "browse", page: 1, sort: "rate", ascending: null }))
      .toBe("/browse?sort=rate&ascending=default");
    expect(parseRoute("/browse?ascending=up").kind).toBe("not-found");
    expect(parseRoute("/browse?ascending=true&ascending=false").kind).toBe("not-found");
  });

  it("round-trips the selected season on legacy and provider-aware anime routes", () => {
    const legacy = { kind: "anime", url: "https://anime3rb.com/titles/example", seasonNumber: 2 } as const;
    expect(parseRoute("/anime/example?season=2")).toEqual(legacy);
    expect(serializeRoute(legacy)).toBe("/anime/example?season=2");

    const provider = {
      kind: "provider-work", providerId: "anime3rb", mediaKind: "series",
      mediaId: "anime3rb:example-series", seasonNumber: 3,
    } as const;
    const path = "/provider/anime3rb/series/anime3rb%3Aexample-series?season=3";
    expect(parseRoute(path)).toEqual(provider);
    expect(serializeRoute(provider)).toBe(path);
    expect(parseRoute("/provider/anime3rb/movie/anime3rb%3Aexample?season=2").kind).toBe("not-found");
    expect(serializeRoute({ ...legacy, seasonNumber: 0 })).toBeNull();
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

describe("providerUrlFromMediaId", () => {
  it("resolves CNo movie and series ids", () => {
    expect(providerUrlFromMediaId("cno", "cno:movie:969681")).toBe("https://cno.to/movie/969681");
    expect(providerUrlFromMediaId("cno", "cno:tv:2287")).toBe("https://cno.to/tv/2287");
    expect(providerUrlFromMediaId("cno", "cno:tv:abc")).toBeNull();
    expect(providerUrlFromMediaId("cno", "anime3rb:one-piece")).toBeNull();
  });
});

describe("Browse sort from a Home shelf", () => {
  it("round-trips a sort key and rejects malformed ones", () => {
    expect(parseRoute("/browse?sort=rate")).toEqual({ kind: "browse", page: 1, sort: "rate" });
    expect(serializeRoute({ kind: "browse", page: 1, sort: "release_date" })).toBe("/browse?sort=release_date");
    expect(parseRoute("/browse?sort=bad%20value").kind).toBe("not-found");
    expect(parseRoute("/browse?sort=a&sort=b").kind).toBe("not-found");
  });
});

describe("search provider in the URL", () => {
  it("round-trips a provider picked in the search field", () => {
    const path = serializeRoute({ kind: "search", query: "ون بيس", provider: "akwam" });
    expect(path).toBe("/search?q=%D9%88%D9%86+%D8%A8%D9%8A%D8%B3&provider=akwam");
    expect(parseRoute(path as string)).toEqual({ kind: "search", query: "ون بيس", provider: "akwam" });
    expect(serializeRoute({ kind: "search", query: "naruto" })).toBe("/search?q=naruto");
  });
});
