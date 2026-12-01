import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canonicalAnimeUrlFromEpisode,
  latestContinueWatchingProgress,
  progressEntriesForAnime,
} from "../src/lib/continue-watching.ts";

function progress(url, at, time = 120, duration = 1200, anime = "Shared display name", manualWatched) {
  return {
    url,
    name: "Episode",
    anime,
    image: "poster.jpg",
    time,
    duration,
    at,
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

test("keeps only the most recently updated episode per anime", () => {
  const older = progress("https://anime3rb.com/episode/one-piece/100", 100);
  const newer = progress("https://anime3rb.com/episode/one-piece/101", 300);
  const anotherAnime = progress("https://anime3rb.com/episode/naruto/20", 200);

  assert.deepEqual(
    latestContinueWatchingProgress([older, anotherAnime, newer]),
    [newer, anotherAnime]
  );
});

test("uses cache order when episode timestamps are identical", () => {
  const newestInCache = progress("https://anime3rb.com/episode/one-piece/101", 200);
  const olderInCache = progress("https://anime3rb.com/episode/one-piece/100", 200);

  assert.deepEqual(latestContinueWatchingProgress([newestInCache, olderInCache]), [newestInCache]);
});

test("uses the canonical URL rather than the display name as the grouping key", () => {
  const one = progress("https://anime3rb.com/episode/one-piece/1", 100, 120, 1200, "Same name");
  const two = progress("https://anime3rb.com/episode/another-series/1", 90, 120, 1200, "Same name");

  assert.deepEqual(latestContinueWatchingProgress([one, two]), [one, two]);
});

test("does not reveal an older episode when the newest episode is completed", () => {
  const older = progress("https://anime3rb.com/episode/one-piece/100", 100);
  const completed = progress("https://anime3rb.com/episode/one-piece/101", 300, 1104, 1200);

  assert.deepEqual(latestContinueWatchingProgress([older, completed]), []);
});


test("manual watched status hides an episode even without meaningful playback progress", () => {
  const manuallyWatched = progress("https://anime3rb.com/episode/one-piece/101", 300, 0, 0, "One Piece", true);
  assert.deepEqual(latestContinueWatchingProgress([manuallyWatched]), []);
});

test("manual unwatched status overrides automatic completion and retains the episode in Continue Watching", () => {
  const manuallyUnwatched = progress("https://anime3rb.com/episode/one-piece/101", 300, 1104, 1200, "One Piece", false);
  assert.deepEqual(latestContinueWatchingProgress([manuallyUnwatched]), [manuallyUnwatched]);
});

test("hides a short anime episode within the final 15 seconds even below 92%", () => {
  const older = progress("https://anime3rb.com/episode/one-piece/100", 100);
  const latestNearEnd = progress("https://anime3rb.com/episode/one-piece/101", 300, 87, 100);

  assert.deepEqual(latestContinueWatchingProgress([older, latestNearEnd]), []);
});

test("does not fall back to an older episode when the newest record is not yet eligible", () => {
  const older = progress("https://anime3rb.com/episode/one-piece/100", 100);
  const newestAtStart = progress("https://anime3rb.com/episode/one-piece/101", 300, 5, 1200);

  assert.deepEqual(latestContinueWatchingProgress([older, newestAtStart]), []);
});

test("ignores malformed and non-Anime3rb episode URLs", () => {
  assert.equal(canonicalAnimeUrlFromEpisode("not a url"), null);
  assert.equal(canonicalAnimeUrlFromEpisode("https://example.com/episode/one-piece/101"), null);
  assert.equal(canonicalAnimeUrlFromEpisode("https://anime3rb.com/episode/one-piece"), null);
  assert.equal(canonicalAnimeUrlFromEpisode("https://anime3rb.com/episode/one-piece/101/"), null);

  const valid = progress("https://anime3rb.com/episode/one-piece/101", 100);
  const invalid = progress("https://example.com/episode/one-piece/101", 200);
  assert.deepEqual(latestContinueWatchingProgress([valid, invalid]), [valid]);
});

test("removing an anime card selects all of its episode records, not other titles with the same name", () => {
  const firstEpisode = progress("https://anime3rb.com/episode/one-piece/100", 100);
  const latestEpisode = progress("https://www.anime3rb.com/episode/one-piece/101", 300);
  const sameDisplayName = progress("https://anime3rb.com/episode/naruto/20", 200);

  assert.deepEqual(
    progressEntriesForAnime([firstEpisode, latestEpisode, sameDisplayName], latestEpisode.url),
    [firstEpisode, latestEpisode]
  );
});

test("does not mutate or merge the independent per-episode progress records", () => {
  const history = [
    progress("https://anime3rb.com/episode/one-piece/100", 100),
    progress("https://anime3rb.com/episode/one-piece/101", 200),
  ];
  const snapshot = structuredClone(history);

  latestContinueWatchingProgress(history);

  assert.deepEqual(history, snapshot);
});
