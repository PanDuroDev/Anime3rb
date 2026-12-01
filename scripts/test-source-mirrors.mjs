import assert from "node:assert/strict";
import test from "node:test";
import {
  mirrorFallbackIndexes,
  sourceMirrorOptionsForSource,
} from "../src/lib/source-mirrors.ts";
import { preserveSourceOrder } from "../src/lib/source-refresh-policy.ts";

const source = (label, res, src, premium = false) => ({
  label,
  res,
  premium,
  src,
});

test("exposes mirrors only for the same numeric resolution on distinct HTTPS hosts", () => {
  const sources = [
    source("720p", 720, "https://cdn-a.example/episode.m3u8"),
    source("720p", 720, "https://cdn-b.example/episode.m3u8"),
    source("1080p", 1080, "https://cdn-c.example/episode.m3u8"),
  ];

  assert.deepEqual(sourceMirrorOptionsForSource(sources, 0), [
    { host: "cdn-a.example", index: 0, sourceIndices: [0] },
    { host: "cdn-b.example", index: 1, sourceIndices: [1] },
  ]);
});

test("does not mistake quality labels or multiple URLs on one host for mirrors", () => {
  const sameHost = [
    source("720p", 720, "https://cdn.example/first.m3u8"),
    source("720p", 720, "https://cdn.example/second.m3u8"),
  ];
  assert.deepEqual(sourceMirrorOptionsForSource(sameHost, 0), []);

  const differentResolutions = [
    source("720p", 720, "https://cdn-a.example/episode.m3u8"),
    source("720p", 1080, "https://cdn-b.example/episode.m3u8"),
  ];
  assert.deepEqual(sourceMirrorOptionsForSource(differentResolutions, 0), []);
});

test("ignores unknown resolutions and Premium entries", () => {
  const unknown = [
    source("Auto", null, "https://cdn-a.example/episode.m3u8"),
    source("Auto", null, "https://cdn-b.example/episode.m3u8"),
  ];
  assert.deepEqual(sourceMirrorOptionsForSource(unknown, 0), []);

  const premium = [
    source("720p", 720, "https://cdn-a.example/episode.m3u8"),
    source("720p", 720, "https://cdn-b.example/episode.m3u8", true),
  ];
  assert.deepEqual(sourceMirrorOptionsForSource(premium, 0), []);
});

test("ignores malformed and non-HTTPS media URLs", () => {
  const sources = [
    source("720p", 720, "https://cdn-a.example/episode.m3u8"),
    source("720p", 720, "http://cdn-b.example/episode.m3u8"),
    source("720p", 720, "not-a-url"),
  ];
  assert.deepEqual(sourceMirrorOptionsForSource(sources, 0), []);
});

test("prefers other mirrors for the same resolution before quality fallback", () => {
  const sources = [
    source("720p", 720, "https://cdn-a.example/episode.m3u8"),
    source("720p", 720, "https://cdn-b.example/episode.m3u8"),
    source("720p", 720, "https://cdn-b.example/episode-backup.m3u8"),
    source("1080p", 1080, "https://cdn-c.example/episode.m3u8"),
  ];

  assert.deepEqual(mirrorFallbackIndexes(sources, 0), [1, 2]);
});

test("keeps the selected host first when refreshed URLs arrive in a different order", () => {
  const previousSources = [
    source("720p", 720, "https://cdn-a.example/old-token.m3u8"),
    source("720p", 720, "https://cdn-b.example/old-token.m3u8"),
  ];
  const refreshedSources = [
    source("720p", 720, "https://cdn-a.example/new-token.m3u8"),
    source("720p", 720, "https://cdn-b.example/new-token.m3u8"),
  ];

  assert.deepEqual(
    preserveSourceOrder(previousSources, [1, 0], refreshedSources, [0, 1]),
    [1, 0],
  );
});
