import { afterEach, expect, it, vi } from "vitest";
import { cachedRequest } from "./request-cache";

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
