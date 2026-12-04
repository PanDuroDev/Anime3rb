import { describe, expect, it } from "vitest";
import type { Progress } from "./api";
import { watchedHistoryEntries } from "./watched-history";

function progress(
  url: string,
  at: number,
  time = 120,
  duration = 1200,
  extra: Record<string, unknown> = {},
): Progress {
  return {
    url,
    name: "Episode",
    anime: "Example Anime",
    image: "",
    time,
    duration,
    at,
    ...extra,
  } as Progress;
}

describe("watchedHistoryEntries", () => {
  it("keeps every episode and sorts by latest activity with a stable timestamp tie-break", () => {
    const sameTimeFirst = progress("https://anime3rb.com/episode/one-piece/8", 300);
    const sameTimeSecond = progress("https://anime3rb.com/episode/one-piece/9", 300);
    const oldest = progress("https://anime3rb.com/episode/one-piece/7", 100);
    const newest = progress("https://anime3rb.com/episode/one-piece/10", 500, 1104, 1200);

    const result = watchedHistoryEntries([sameTimeFirst, sameTimeSecond, oldest, newest]);

    expect(result.map((entry) => entry.url)).toEqual([
      newest.url,
      sameTimeFirst.url,
      sameTimeSecond.url,
      oldest.url,
    ]);
    expect(result[0].completed).toBe(true);
    expect(result.some((entry) => entry.url === oldest.url)).toBe(true);
  });

  it("uses manual watched overrides without dropping saved records", () => {
    const manuallyWatched = progress(
      "https://anime3rb.com/episode/one-piece/11",
      400,
      0,
      0,
      { manualWatched: true },
    );
    const manuallyUnwatched = progress(
      "https://anime3rb.com/episode/one-piece/12",
      300,
      1104,
      1200,
      { manualWatched: false },
    );

    const result = watchedHistoryEntries([manuallyWatched, manuallyUnwatched]);

    expect(result).toHaveLength(2);
    expect(result[0].completed).toBe(true);
    expect(result[0].progressPercent).toBe(100);
    expect(result[1].completed).toBe(false);
    expect(result[1].progressPercent).toBe(92);
  });


  it("preserves canonical provider identity for history rows with no legacy route", () => {
    const external = progress("https://provider.example/watch/item-3", 600, 300, 1200, {
      providerId: "provider-b",
      mediaId: "provider-b:work-4",
      playbackItemId: "provider-b:item-3",
      canonicalWorkId: "kitsu:4",
    });
    const [entry] = watchedHistoryEntries([external]);
    expect(entry.animeUrl).toBeNull();
    expect(entry.providerId).toBe("provider-b");
    expect(entry.mediaId).toBe("provider-b:work-4");
    expect(entry.playbackItemId).toBe("provider-b:item-3");
    expect(entry.workIdentityKey).toContain("kitsu:4");
    expect(entry.progressPercent).toBe(25);
  });

  it("keeps entries with unavailable metadata safe and marks invalid destinations as non-navigable", () => {
    const missingMetadata = progress("https://example.com/episode/missing/3", 100, 0, 0);
    missingMetadata.name = "";
    missingMetadata.anime = "";
    missingMetadata.image = "";

    const [entry] = watchedHistoryEntries([missingMetadata]);

    expect(entry.animeUrl).toBeNull();
    expect(entry.episodeNumber).toBeNull();
    expect(entry.anime).toBe("");
    expect(entry.name).toBe("");
    expect(entry.progressPercent).toBe(0);
  });
});
