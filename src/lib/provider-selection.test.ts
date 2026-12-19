import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PROVIDER_ID,
  getSelectedProvider,
  isSearchProviderEnabled,
  resolveProvider,
  setSelectedProvider,
  subscribeProvider,
} from "./provider-selection";

describe("provider selection", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("defaults to Anime3rb", () => {
    expect(getSelectedProvider()).toBe(DEFAULT_PROVIDER_ID);
  });

  it("persists the selection and notifies subscribers", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeProvider(listener);

    setSelectedProvider("cno");

    expect(getSelectedProvider()).toBe("cno");
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    setSelectedProvider("anime3rb");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("lets an explicit provider override the stored selection", () => {
    setSelectedProvider("cno");
    expect(resolveProvider("anime3rb")).toBe("anime3rb");
    expect(resolveProvider()).toBe("cno");
  });

  it("reports an individual search provider setting independently of the all-off fallback", () => {
    expect(isSearchProviderEnabled("cno", [])).toBe(true);
    expect(isSearchProviderEnabled("cno", ["cno"])).toBe(false);
    expect(isSearchProviderEnabled("anime3rb", ["cno"])).toBe(true);
    expect(isSearchProviderEnabled("cno", ["anime3rb", "cno", "akwam"])).toBe(false);
  });
});
