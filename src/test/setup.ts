import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

const tauriMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  getCurrentWindow: vi.fn(),
  getVersion: vi.fn(),
  openUrl: vi.fn(),
  relaunch: vi.fn(),
  check: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: tauriMocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: tauriMocks.listen }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: tauriMocks.getCurrentWindow,
}));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: tauriMocks.getVersion }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: tauriMocks.openUrl }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: tauriMocks.relaunch }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: tauriMocks.check }));

beforeEach(() => {
  vi.resetAllMocks();

  tauriMocks.invoke.mockRejectedValue(
    new Error("Unexpected Tauri invoke in a component test."),
  );
  tauriMocks.listen.mockResolvedValue(vi.fn());
  tauriMocks.getCurrentWindow.mockReturnValue({
    setFullscreen: vi.fn().mockResolvedValue(undefined),
  });
  tauriMocks.getVersion.mockResolvedValue("0.3.6");
  tauriMocks.openUrl.mockResolvedValue(undefined);
  tauriMocks.relaunch.mockResolvedValue(undefined);
  tauriMocks.check.mockResolvedValue(null);
});

afterEach(cleanup);

// jsdom has no viewport observer. Use each component's eager-loading fallback.
Object.defineProperty(globalThis, "IntersectionObserver", {
  configurable: true,
  value: undefined,
});
