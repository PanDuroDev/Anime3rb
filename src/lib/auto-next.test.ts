import { beforeEach, expect, it, vi } from "vitest";
import {
  AUTO_NEXT_STORAGE_KEY,
  readAutoNextPreference,
  writeAutoNextPreference,
} from "./auto-next";

beforeEach(() => {
  localStorage.removeItem(AUTO_NEXT_STORAGE_KEY);
});

it("is disabled by default", () => {
  expect(readAutoNextPreference()).toBe(false);
});

it("persists enabled and disabled choices", () => {
  writeAutoNextPreference(true);
  expect(readAutoNextPreference()).toBe(true);

  writeAutoNextPreference(false);
  expect(readAutoNextPreference()).toBe(false);
});

it("defaults to disabled when local storage cannot be read", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("Storage unavailable");
  });

  expect(readAutoNextPreference()).toBe(false);
});

it("does not interrupt playback when local storage cannot be written", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Storage unavailable");
  });

  expect(() => writeAutoNextPreference(true)).not.toThrow();
});
