import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canonicalAnimeUrlFromEpisode,
  latestContinueWatchingProgress,
  progressEntriesForAnime,
} from "../src/lib/continue-watching.ts";

function progress(url, at, time = 120, duration = 1200, anime = "Shared display name", manualWatched, identity = {}) {
  return {
    url,
    name: "Episode",
    anime,
    image: "poster.jpg",
    time,
    duration,
    at,
    ...identity,
    ...(manualWatched === undefined ? {} : { manualWatched }),
  };
}

test("normalizes host aliases and slug casing to one canonical anime URL", () => {
  assert.equal(
    canonicalAnimeUrlFromEpisode("https://www.anime3rb.com/episode/ONE-PIECE/101?source=history"),
    "https://anime3rb.com/titles/one-piece"
  );
  assert.equal(
    canonicalAnimeUrlFromEpisode("https://anime3rb.com/episode/one-piece/0007"),
    "https://anime3rb.com/titles/one-piece"
  );
  assert.equal(canonicalAnimeUrlFromEpisode("https://anime3rb.com/episode/one-piece/7#episode"), null);
  assert.equal(canonicalAnimeUrlFromEpisode("https://anime3rb.com/episode/one-piece/7#"), null);
});

test("keeps only the most recently updated playback item per Anime3rb work", () => {
  const older = progress("https://anime3rb.com/episode/one-piece/100", 100);
  const newer = progress("https://anime3rb.com/episode/one-piece/101", 300);
  const anotherAnime = progress("https://anime3rb.com/episode/naruto/20", 200);
  assert.deepEqual(latestContinueWatchingProgress([older, anotherAnime, newer]), [newer, anotherAnime]);
});

test("uses cache order when episode timestamps are identical", () => {
  const newestInCache = progress("https://anime3rb.com/episode/one-piece/101", 200);
  const olderInCache = progress("https://anime3rb.com/episode/one-piece/100", 200);
  assert.deepEqual(latestContinueWatchingProgress([newestInCache, olderInCache]), [newestInCache]);
});

test("uses work identity rather than a display name as the grouping key", () => {
  const one = progress("https://anime3rb.com/episode/one-piece/1", 100, 120, 1200, "Same name");
  const two = progress("https://anime3rb.com/episode/another-series/1", 90, 120, 1200, "Same name");
  assert.deepEqual(latestContinueWatchingProgress([one, two]), [one, two]);
});

test("merges continue-watching rows across providers only with a trusted shared work id", () => {
  const providerA = progress("https://a.example.test/watch/12", 100, 120, 1200, "Example", undefined, {
    providerId: "provider-a",
    mediaId: "provider-a:42",
    playbackItemId: "provider-a:episode-12",
    canonicalWorkId: "kitsu:42",
  });
  const providerB = progress("https://b.example.test/episode/12", 200, 240, 1200, "Other display name", undefined, {
    providerId: "provider-b",
    mediaId: "provider-b:900",
    playbackItemId: "provider-b:episode-12",
    canonicalWorkId: "kitsu:42",
  });
  assert.deepEqual(latestContinueWatchingProgress([providerA, providerB]), [providerB]);
  assert.deepEqual(progressEntriesForAnime([providerA, providerB], providerA), [providerA, providerB]);
});

test("groups older rows without a canonical id with newer rows for the same provider work", () => {
  const migrated = progress("https://anime3rb.com/episode/one-piece/100", 100, 120, 1200, "One Piece");
  const fresh = progress("https://anime3rb.com/episode/one-piece/101", 200, 120, 1200, "One Piece", undefined, {
    canonicalWorkId: "kitsu:1",
  });
  assert.deepEqual(latestContinueWatchingProgress([migrated, fresh]), [fresh]);
  assert.deepEqual(progressEntriesForAnime([migrated, fresh], migrated.url), [migrated, fresh]);
  assert.deepEqual(progressEntriesForAnime([migrated, fresh], fresh.url), [migrated, fresh]);
});

test("does not merge providers based on a matching title without a canonical id", () => {
  const providerA = progress("https://a.example.test/watch/12", 100, 120, 1200, "Same title", undefined, {
    providerId: "provider-a",
    mediaId: "provider-a:42",
    playbackItemId: "provider-a:episode-12",
  });
  const providerB = progress("https://b.example.test/watch/12", 200, 120, 1200, "Same title", undefined, {
    providerId: "provider-b",
    mediaId: "provider-b:42",
    playbackItemId: "provider-b:episode-12",
  });
  assert.deepEqual(latestContinueWatchingProgress([providerA, providerB]), [providerB, providerA]);
});

test("does not reveal an older episode when the newest episode is completed", () => {
  const older = progress("https://anime3rb.com/episode/one-piece/100", 100);
  const completed = progress("https://anime3rb.com/episode/one-piece/101", 300, 1104, 1200);
  assert.deepEqual(latestContinueWatchingProgress([older, completed]), []);
});

test("manual watched and unwatched statuses override automatic completion", () => {
  const watched = progress("https://anime3rb.com/episode/one-piece/101", 300, 0, 0, "One Piece", true);
  const unwatched = progress("https://anime3rb.com/episode/naruto/101", 200, 0, 0, "Naruto", false);
  assert.deepEqual(latestContinueWatchingProgress([watched, unwatched]), [unwatched]);
});

test("hides a short episode within the final 15 seconds even below 92%", () => {
  const older = progress("https://anime3rb.com/episode/one-piece/100", 100);
  const latestNearEnd = progress("https://anime3rb.com/episode/one-piece/101", 300, 87, 100);
  assert.deepEqual(latestContinueWatchingProgress([older, latestNearEnd]), []);
});

test("does not fall back to an older item when the newest record is not yet eligible", () => {
  const older = progress("https://anime3rb.com/episode/one-piece/100", 100);
  const newestAtStart = progress("https://anime3rb.com/episode/one-piece/101", 300, 5, 1200);
  assert.deepEqual(latestContinueWatchingProgress([older, newestAtStart]), []);
});

test("retains unsupported-provider and legacy rows instead of dropping history", () => {
  assert.equal(canonicalAnimeUrlFromEpisode("not a url"), null);
  assert.equal(canonicalAnimeUrlFromEpisode("https://example.com/episode/one-piece/101"), null);
  assert.equal(canonicalAnimeUrlFromEpisode("https://anime3rb.com/episode/one-piece"), null);
  assert.equal(canonicalAnimeUrlFromEpisode("https://anime3rb.com/episode/one-piece/101/"), null);

  const valid = progress("https://anime3rb.com/episode/one-piece/101", 100);
  const external = progress("https://provider.example/watch/101", 200, 120, 1200, "External", undefined, {
    providerId: "provider-c",
    mediaId: "provider-c:work-1",
    playbackItemId: "provider-c:item-101",
  });
  const legacy = progress("not a url", 50);
  assert.deepEqual(latestContinueWatchingProgress([valid, external, legacy]), [external, valid, legacy]);
});

test("removing a continue-watching work selects all its provider and episode rows", () => {
  const firstProvider = progress("https://a.example.test/watch/100", 100, 120, 1200, "Example", undefined, {
    providerId: "provider-a",
    mediaId: "provider-a:1",
    playbackItemId: "provider-a:episode-100",
    canonicalWorkId: "kitsu:1",
  });
  const secondProvider = progress("https://b.example.test/watch/101", 300, 120, 1200, "Example", undefined, {
    providerId: "provider-b",
    mediaId: "provider-b:2",
    playbackItemId: "provider-b:episode-101",
    canonicalWorkId: "kitsu:1",
  });
  const sameDisplayName = progress("https://anime3rb.com/episode/naruto/20", 200);
  assert.deepEqual(
    progressEntriesForAnime([firstProvider, secondProvider, sameDisplayName], firstProvider),
    [firstProvider, secondProvider]
  );
});

test("does not mutate independent playback progress records", () => {
  const history = [
    progress("https://anime3rb.com/episode/one-piece/100", 100),
    progress("https://anime3rb.com/episode/one-piece/101", 200),
  ];
  const snapshot = structuredClone(history);
  latestContinueWatchingProgress(history);
  assert.deepEqual(history, snapshot);
});
