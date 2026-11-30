import assert from "node:assert/strict";
import test from "node:test";
import {
  hasFreshSourceUrls,
  isRetryableMediaFailure,
  preserveSourceOrder,
  recordSourceFailure,
  shouldRefreshSources,
} from "../src/lib/source-refresh-policy.ts";

test("classifies network media errors and explicit expired/CDN HTTP statuses as retryable", () => {
  assert.equal(isRetryableMediaFailure(2, "Network error"), true);
  for (const status of [401, 403, 404, 408, 410, 425, 429, 500, 502, 503]) {
    assert.equal(isRetryableMediaFailure(4, `HTTP ${status}`), true);
  }
});

test("does not classify decode, abort, or unsupported-format failures as network failures", () => {
  assert.equal(isRetryableMediaFailure(1, "Playback aborted"), false);
  assert.equal(isRetryableMediaFailure(3, "Decode error"), false);
  assert.equal(isRetryableMediaFailure(4, "Format not supported"), false);
});

test("refreshes only after every source in the current fallback order fails for a network reason", () => {
  const order = [2, 0, 1];
  const allNetwork = new Map([[2, "network"], [0, "network"], [1, "network"]]);
  assert.equal(shouldRefreshSources(order, new Set(order), allNetwork, false), true);
  assert.equal(shouldRefreshSources(order, new Set([2, 0]), new Map([[2, "network"], [0, "network"]]), false), false);
  assert.equal(shouldRefreshSources(order, new Set(order), new Map([[2, "network"], [0, "other"], [1, "network"]]), false), false);
  assert.equal(shouldRefreshSources([], new Set(), allNetwork, false), false);
});

test("keeps manual quality selection scoped to the current fallback order", () => {
  const manualOrder = [2, 0, 1];
  const partialFailures = new Map([[2, "network"], [0, "network"]]);
  const allFailures = new Map([[2, "network"], [0, "network"], [1, "network"]]);
  assert.equal(shouldRefreshSources(manualOrder, new Set([2, 0]), partialFailures, false), false);
  assert.equal(shouldRefreshSources(manualOrder, new Set(manualOrder), allFailures, false), true);
  assert.equal(shouldRefreshSources(manualOrder, new Set(manualOrder), allFailures, true), false);
});

test("accepts a refreshed source list only when at least one URL is new", () => {
  const previous = [{ src: "https://cdn.example/old-720" }, { src: "https://cdn.example/old-480" }];
  assert.equal(hasFreshSourceUrls(previous, [{ src: "https://cdn.example/old-720" }]), false);
  assert.equal(hasFreshSourceUrls(previous, [{ src: "" }, { src: "https://cdn.example/new-720" }]), true);
  assert.equal(hasFreshSourceUrls(previous, []), false);
});

test("maps refreshed URLs to the previous quality preference order", () => {
  const oldSources = [
    { label: "1080p", res: "1080", premium: false },
    { label: "720p", res: "720p", premium: false },
    { label: "480p", res: "480", premium: false },
  ];
  const newSources = [
    { label: "480p", res: 480, premium: false },
    { label: "1080p", res: 1080, premium: false },
    { label: "720p", res: 720, premium: false },
    { label: "360p", res: 360, premium: false },
  ];
  assert.deepEqual(preserveSourceOrder(oldSources, [1, 0, 2], newSources), [2, 1, 0, 3]);
});

test("does not reintroduce Android qualities above 720p after refreshing", () => {
  const previousSources = [
    { label: "720p", res: 720, premium: false },
  ];
  const refreshedSources = [
    { label: "1080p", res: 1080, premium: false },
    { label: "720p", res: 720, premium: false },
    { label: "480p", res: 480, premium: false },
    { label: "360p", res: 360, premium: false },
  ];

  // Android's preferred order intentionally omits 1080p while <=720p options exist.
  assert.deepEqual(
    preserveSourceOrder(previousSources, [0], refreshedSources, [1, 2, 3]),
    [1, 2, 3],
  );
});

test("drops an old high-resolution source when refreshed Android options fit the 720p limit", () => {
  const previous = [{ label: "1080p", res: 1080, premium: false }];
  const refreshed = [
    { label: "1080p", res: 1080, premium: false },
    { label: "720p", res: 720, premium: false },
    { label: "480p", res: 480, premium: false },
  ];
  assert.deepEqual(preserveSourceOrder(previous, [0], refreshed, [1, 2]), [1, 2]);
});

test("does not map different known resolutions by a shared generic label", () => {
  const previous = [{ label: "HD", res: 720, premium: false }];
  const refreshed = [
    { label: "HD", res: 1080, premium: false },
    { label: "HD", res: 720, premium: false },
  ];
  assert.deepEqual(preserveSourceOrder(previous, [0], refreshed, [0, 1]), [1, 0]);
});

test("keeps unknown quality entries stable while remapping source indexes", () => {
  const oldSources = [
    { label: "Unknown quality", res: null, premium: false },
    { label: "720p", res: 720, premium: false },
  ];
  const newSources = [
    { label: "720p", res: 720, premium: false },
    { label: "Unknown quality", res: null, premium: false },
  ];
  assert.deepEqual(preserveSourceOrder(oldSources, [0, 1], newSources), [1, 0]);
});

test("does not add Premium sources to refresh fallback when free sources exist", () => {
  const previous = [
    { label: "720p", res: "720", premium: false },
    { label: "1080p Premium", res: "1080", premium: true },
  ];
  const refreshed = [
    { label: "1080p Premium", res: 1080, premium: true },
    { label: "720p", res: 720, premium: false },
    { label: "480p Premium", res: 480, premium: true },
  ];
  assert.deepEqual(preserveSourceOrder(previous, [0], refreshed), [1]);
});

test("prefers a newly available free source over a formerly preferred Premium-only source", () => {
  const previous = [{ label: "1080p Premium", res: 1080, premium: true }];
  const refreshed = [
    { label: "1080p Premium", res: 1080, premium: true },
    { label: "720p", res: 720, premium: false },
  ];
  assert.deepEqual(preserveSourceOrder(previous, [0], refreshed), [1]);
});

test("updates a duplicate source failure when a later media error provides a network diagnosis", () => {
  const initiallyOther = new Map([[0, "other"]]);
  const upgraded = recordSourceFailure(initiallyOther, 0, "network");
  assert.equal(upgraded.get(0), "network");
  const preserved = recordSourceFailure(upgraded, 0, "other");
  assert.equal(preserved.get(0), "network");
});

test("does not refresh until every source is currently marked failed", () => {
  const order = [0, 1];
  const kinds = new Map([[0, "network"], [1, "network"]]);
  assert.equal(shouldRefreshSources(order, new Set([0]), kinds, false), false);
  assert.equal(shouldRefreshSources(order, new Set(order), kinds, false), true);
});
