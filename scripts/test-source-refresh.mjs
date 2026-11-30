import assert from "node:assert/strict";
import test from "node:test";
import {
  hasFreshSourceUrls,
  isRetryableMediaFailure,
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

test("refreshes only after every automatic source failed for a network reason", () => {
  const order = [2, 0, 1];
  const allNetwork = new Map([[2, "network"], [0, "network"], [1, "network"]]);
  assert.equal(shouldRefreshSources(order, allNetwork, false, false), true);
  assert.equal(shouldRefreshSources(order, new Map([[2, "network"], [0, "network"]]), false, false), false);
  assert.equal(shouldRefreshSources(order, new Map([[2, "network"], [0, "other"], [1, "network"]]), false, false), false);
  assert.equal(shouldRefreshSources([], allNetwork, false, false), false);
});

test("does not refresh after manual quality selection or after the one allowed refresh", () => {
  const failures = new Map([[0, "network"], [1, "network"]]);
  assert.equal(shouldRefreshSources([0, 1], failures, true, false), false);
  assert.equal(shouldRefreshSources([0, 1], failures, false, true), false);
});

test("accepts a refreshed source list only when at least one URL is new", () => {
  const previous = [{ src: "https://cdn.example/old-720" }, { src: "https://cdn.example/old-480" }];
  assert.equal(hasFreshSourceUrls(previous, [{ src: "https://cdn.example/old-720" }]), false);
  assert.equal(hasFreshSourceUrls(previous, [{ src: "" }, { src: "https://cdn.example/new-720" }]), true);
  assert.equal(hasFreshSourceUrls(previous, []), false);
});
