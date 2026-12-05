import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reconcileProviderSelection } from "./api";
import { getSelectedProvider, setSelectedProvider } from "./provider-selection";

describe("reconcileProviderSelection", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(invoke).mockReset();
  });

  it("falls back to Anime3rb when the saved provider is gone", async () => {
    setSelectedProvider("cno");
    vi.mocked(invoke).mockResolvedValue([{ id: "anime3rb", name: "Anime3rb" }]);
    await reconcileProviderSelection();
    expect(getSelectedProvider()).toBe("anime3rb");
  });

  it("keeps a provider that is still registered", async () => {
    setSelectedProvider("cno");
    vi.mocked(invoke).mockResolvedValue([
      { id: "anime3rb", name: "Anime3rb" },
      { id: "cno", name: "CNo" },
    ]);
    await reconcileProviderSelection();
    expect(getSelectedProvider()).toBe("cno");
  });
});
