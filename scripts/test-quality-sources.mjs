import assert from "node:assert/strict";
import test from "node:test";
import { filterFreeSources } from "../src/lib/quality-sources.js";

const source = (label, premium = false) => ({
  label,
  res: label.match(/\d+/)?.[0] ?? "720",
  premium,
  src: `https://video.example/${encodeURIComponent(label)}.m3u8`,
});

test("keeps free sources and removes sources explicitly flagged Premium", () => {
  const free = source("1080p");
  const result = filterFreeSources([
    free,
    source("720p Premium", true),
    source("480p", true),
  ]);

  assert.deepEqual(result, [free]);
});

test("removes Premium labels even when the metadata flag is missing or false", () => {
  const free = source("720p");
  const result = filterFreeSources([
    free,
    source("1080p Premium", false),
    source("PREMIUM 480p", false),
  ]);

  assert.deepEqual(result, [free]);
});

test("recognizes Premium labels separated by underscores like the Rust scraper", () => {
  const free = source("720p");
  assert.deepEqual(filterFreeSources([
    free,
    source("720p_Premium", false),
    source("PREMIUM_480p", false),
  ]), [free]);
});

test("returns no fallback candidates when every source is Premium", () => {
  assert.deepEqual(filterFreeSources([
    source("1080p", true),
    source("720p Premium", false),
  ]), []);
});

test("handles empty and invalid source collections safely", () => {
  assert.deepEqual(filterFreeSources([]), []);
  assert.deepEqual(filterFreeSources(null), []);
  assert.deepEqual(filterFreeSources([null, "not-a-source"]), []);
});
