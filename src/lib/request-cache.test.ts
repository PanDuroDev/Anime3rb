import { afterEach, expect, it, vi } from "vitest";
import { cachedRequest, expireAllRequests, heldRequest, primeRequest } from "./request-cache";

afterEach(() => {
  vi.useRealTimers();
});

it("deduplicates concurrent reads with the same provider-scoped key", async () => {
  let resolveLoad!: (value: string[]) => void;
  const load = vi.fn(() => new Promise<string[]>((resolve) => {
    resolveLoad = resolve;
  }));

  const first = cachedRequest("anime3rb:catalog:page-2", 5_000, load);
  const second = cachedRequest("anime3rb:catalog:page-2", 5_000, load);

  expect(first).toBe(second);
  expect(load).toHaveBeenCalledTimes(1);
  resolveLoad(["first"]);
  await expect(first).resolves.toEqual(["first"]);
  await expect(second).resolves.toEqual(["first"]);
});

it("returns a fresh cached value without making another request", async () => {
  const load = vi.fn().mockResolvedValue(["cached"]);
  await expect(cachedRequest("anime3rb:catalog:fresh", 5_000, load))
    .resolves.toEqual(["cached"]);
  await expect(cachedRequest("anime3rb:catalog:fresh", 5_000, load))
    .resolves.toEqual(["cached"]);
  expect(load).toHaveBeenCalledTimes(1);
});

it("serves a bounded stale value after a refresh fails and throttles retries", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-04T00:00:00.000Z"));

  const firstLoad = vi.fn().mockResolvedValue(["cached catalogue"]);
  await expect(cachedRequest("anime3rb:catalog:stale", 1_000, firstLoad))
    .resolves.toEqual(["cached catalogue"]);

  await vi.advanceTimersByTimeAsync(1_001);
  const failingLoad = vi.fn().mockRejectedValue(new Error("provider unavailable"));
  await expect(cachedRequest("anime3rb:catalog:stale", 1_000, failingLoad))
    .resolves.toEqual(["cached catalogue"]);

  await expect(cachedRequest("anime3rb:catalog:stale", 1_000, failingLoad))
    .resolves.toEqual(["cached catalogue"]);
  expect(failingLoad).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(30_001);
  await expect(cachedRequest("anime3rb:catalog:stale", 1_000, failingLoad))
    .resolves.toEqual(["cached catalogue"]);
  expect(failingLoad).toHaveBeenCalledTimes(2);
});

it("does not hide an error when no usable cached value exists", async () => {
  const load = vi.fn().mockRejectedValue(new Error("provider unavailable"));
  await expect(cachedRequest("anime3rb:catalog:no-stale", 1_000, load))
    .rejects.toThrow("provider unavailable");
  expect(load).toHaveBeenCalledTimes(1);
});

it("stops serving stale data after its grace period expires", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-04T00:00:00.000Z"));

  await cachedRequest("anime3rb:catalog:expired", 1_000, async () => ["old"]);
  await vi.advanceTimersByTimeAsync(60 * 60 * 1_000 + 1_001);

  await expect(cachedRequest("anime3rb:catalog:expired", 1_000, async () => {
    throw new Error("provider unavailable");
  })).rejects.toThrow("provider unavailable");
});


it("never extends stale data beyond its maximum stale deadline after a failed refresh", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-04T00:00:00.000Z"));

  const key = "anime3rb:catalog:stale-deadline";
  await cachedRequest(key, 1_000, async () => ["old catalogue"]);
  // Stop just before the one-hour stale grace period expires.
  await vi.advanceTimersByTimeAsync(60 * 60 * 1_000 + 1_000 - 10);

  const failingRefresh = vi.fn().mockRejectedValue(new Error("provider unavailable"));
  await expect(cachedRequest(key, 1_000, failingRefresh)).resolves.toEqual(["old catalogue"]);

  // Cross staleUntil, but remain inside the 30-second retry throttle.
  await vi.advanceTimersByTimeAsync(11);
  const nextFailure = vi.fn().mockRejectedValue(new Error("provider unavailable"));
  await expect(cachedRequest(key, 1_000, nextFailure)).rejects.toThrow("provider unavailable");
  expect(nextFailure).toHaveBeenCalledTimes(1);
});

it("refreshing a cached key at capacity never evicts another entry", async () => {
  vi.useFakeTimers();
  const keys = Array.from({ length: 120 }, (_, index) => `capacity:${index}`);
  for (const key of keys.slice(1)) {
    await cachedRequest(key, 60_000, () => Promise.resolve(key));
  }
  // The newest entry expires sooner than the others.
  await cachedRequest(keys[0], 1_000, () => Promise.resolve("first"));
  vi.advanceTimersByTime(2_000);
  await expect(cachedRequest(keys[0], 1_000, () => Promise.resolve("refreshed"))).resolves.toBe("refreshed");

  const reload = vi.fn(() => Promise.resolve("reloaded"));
  for (const key of keys.slice(1)) {
    await expect(cachedRequest(key, 60_000, reload)).resolves.toBe(key);
  }
  expect(reload).not.toHaveBeenCalled();
});

it("asks again for everything after a refresh, and keeps the old answer if that fails", async () => {
  const load = vi.fn().mockResolvedValueOnce("old").mockRejectedValueOnce(new Error("offline"));
  await cachedRequest("refresh:all", 60_000, load);
  expireAllRequests();
  await expect(cachedRequest("refresh:all", 60_000, load)).resolves.toBe("old");
  expect(load).toHaveBeenCalledTimes(2);
});

it("answers from what an earlier start kept only while that is fresh", async () => {
  const load = vi.fn().mockResolvedValue("new");
  primeRequest("primed:fresh", "kept", 5_000, 4_000);
  await expect(cachedRequest("primed:fresh", 5_000, load)).resolves.toBe("kept");
  expect(load).not.toHaveBeenCalled();

  primeRequest("primed:old", "kept", 5_000, 5_000);
  expect(heldRequest("primed:old")).toBeUndefined();
  await expect(cachedRequest("primed:old", 5_000, load)).resolves.toBe("new");
  // Newer answers are never replaced by kept ones.
  primeRequest("primed:old", "kept", 5_000, 0);
  expect(heldRequest("primed:old")).toBe("new");
});
