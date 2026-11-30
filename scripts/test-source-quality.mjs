import assert from "node:assert/strict";
import test from "node:test";
import {
  parseSourceResolution,
  preferredSourceOrder,
  sourceQualityLabel,
} from "../src/lib/source-quality.ts";

test("parses numeric resolutions and strings with an optional p suffix", () => {
  assert.equal(parseSourceResolution(720), 720);
  assert.equal(parseSourceResolution("720"), 720);
  assert.equal(parseSourceResolution("720p"), 720);
  assert.equal(parseSourceResolution(" 1080P "), 1080);
});

test("keeps missing, malformed and non-integral resolutions unknown", () => {
  assert.equal(parseSourceResolution(null), null);
  assert.equal(parseSourceResolution(undefined), null);
  assert.equal(parseSourceResolution("Auto"), null);
  assert.equal(parseSourceResolution("720p HDR"), null);
  assert.equal(parseSourceResolution(0), null);
  assert.equal(parseSourceResolution(720.5), null);
});

test("uses a useful fallback label but preserves a provider label", () => {
  assert.equal(sourceQualityLabel({ label: "  Full HD ", res: 1080 }), "Full HD");
  assert.equal(sourceQualityLabel({ label: "", res: 720 }), "720p");
  assert.equal(sourceQualityLabel({ res: "720p" }), "720p");
  assert.equal(sourceQualityLabel({ label: "", res: null }), "Unknown quality");
});

test("orders desktop sources by resolution and keeps unknowns last stably", () => {
  const sources = [
    { label: "unknown", res: null, premium: false },
    { label: "720p", res: 720, premium: false },
    { label: "1080p", res: 1080, premium: false },
    { label: "720p alt", res: "720p", premium: false },
  ];
  assert.deepEqual(preferredSourceOrder(sources, false), [2, 1, 3, 0]);
});

test("keeps Android at or below 720p first and does not discard unknown sources", () => {
  const sources = [
    { label: "1080p", res: 1080, premium: false },
    { label: "480p", res: 480, premium: false },
    { label: "720p", res: "720p", premium: false },
    { label: "unknown", res: null, premium: false },
    { label: "2160p", res: 2160, premium: false },
  ];
  assert.deepEqual(preferredSourceOrder(sources, true), [2, 1, 3]);
});

test("falls back to the lowest known Android resolution when none fits the limit", () => {
  const sources = [
    { label: "1440p", res: 1440, premium: false },
    { label: "1080p", res: "1080p", premium: false },
    { label: "unknown", res: null, premium: false },
    { label: "2160p", res: 2160, premium: false },
  ];
  assert.deepEqual(preferredSourceOrder(sources, true), [1, 0, 3, 2]);
});

test("strictly excludes Premium flags and labels when requested", () => {
  const sources = [
    { label: "2160p Premium", res: 2160, premium: true },
    { label: "1080p Premium", res: 1080, premium: false },
    { label: "720p", res: 720, premium: false },
  ];
  assert.deepEqual(preferredSourceOrder(sources, false, true), [2]);
  assert.deepEqual(preferredSourceOrder(sources.slice(0, 2), false, true), []);
});

test("prefers free sources while retaining the premium-only fallback", () => {
  const sources = [
    { label: "premium", res: 2160, premium: true },
    { label: "free", res: 720, premium: false },
    { label: "premium", res: 1080, premium: true },
  ];
  assert.deepEqual(preferredSourceOrder(sources, false), [1]);

  const premiumOnly = [sources[0], sources[2]];
  assert.deepEqual(preferredSourceOrder(premiumOnly, false), [0, 1]);
});
