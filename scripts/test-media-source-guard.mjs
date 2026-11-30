import assert from "node:assert/strict";
import test from "node:test";
import { isCurrentMediaSourceEvent, isFatalMediaError } from "../src/lib/media-source-guard.ts";

const makeNode = (src, currentSrc = src) => ({ src, currentSrc });

test("accepts events from the active element and selected source", () => {
  const active = makeNode("https://cdn.example/720.m3u8");
  assert.equal(isCurrentMediaSourceEvent(active, active, active.src), true);
  assert.equal(isCurrentMediaSourceEvent(active, active, active.src, true), true);
});

test("rejects a delayed event from a detached element even when its URL matches", () => {
  const previous = makeNode("https://cdn.example/720.m3u8");
  const active = makeNode("https://cdn.example/720.m3u8");
  assert.equal(isCurrentMediaSourceEvent(active, previous, previous.src), false);
});

test("rejects events whose element source no longer matches the active URL", () => {
  const active = makeNode("https://cdn.example/1080.m3u8");
  assert.equal(
    isCurrentMediaSourceEvent(active, active, "https://cdn.example/720.m3u8"),
    false,
  );
});

test("allows early source events but requires currentSrc for selected-source readiness events", () => {
  const active = makeNode("https://cdn.example/720.m3u8", "");
  assert.equal(isCurrentMediaSourceEvent(active, active, active.src), true);
  assert.equal(isCurrentMediaSourceEvent(active, active, active.src, true), false);
});

test("rejects events when the active element or expected source is unavailable", () => {
  const eventNode = makeNode("https://cdn.example/720.m3u8");
  assert.equal(isCurrentMediaSourceEvent(null, eventNode, eventNode.src), false);
  assert.equal(isCurrentMediaSourceEvent(eventNode, eventNode, ""), false);
});

test("does not mark an aborted media fetch as a failed quality", () => {
  assert.equal(isFatalMediaError(1), false);
  assert.equal(isFatalMediaError(null), false);
  assert.equal(isFatalMediaError(undefined), false);
});

test("marks network, decode, and unsupported-source errors as fatal", () => {
  assert.equal(isFatalMediaError(2), true);
  assert.equal(isFatalMediaError(3), true);
  assert.equal(isFatalMediaError(4), true);
  assert.equal(isFatalMediaError(0), false);
});
