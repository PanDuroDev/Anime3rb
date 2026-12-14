import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

const tauriMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(),
  onBackButtonPress: vi.fn(),
  exit: vi.fn(),
  listen: vi.fn(),
  getCurrentWindow: vi.fn(),
  getVersion: vi.fn(),
  openUrl: vi.fn(),
  relaunch: vi.fn(),
  check: vi.fn(),
  getCurrent: vi.fn(),
  onOpenUrl: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: tauriMocks.invoke,
  isTauri: tauriMocks.isTauri,
  // Mirrors the Windows form of Tauri custom-protocol URLs.
  convertFileSrc: (path: string, protocol = "asset") => `http://${protocol}.localhost/${encodeURIComponent(path)}`,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: tauriMocks.listen }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: tauriMocks.getCurrentWindow,
}));
vi.mock("@tauri-apps/api/app", () => ({
  getVersion: tauriMocks.getVersion,
  onBackButtonPress: tauriMocks.onBackButtonPress,
  exit: tauriMocks.exit,
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: tauriMocks.openUrl }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: tauriMocks.relaunch }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: tauriMocks.check }));
vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: tauriMocks.getCurrent,
  onOpenUrl: tauriMocks.onOpenUrl,
}));

beforeEach(() => {
  vi.resetAllMocks();

  tauriMocks.invoke.mockRejectedValue(
    new Error("Unexpected Tauri invoke in a component test."),
  );
  tauriMocks.isTauri.mockReturnValue(false);
  tauriMocks.onBackButtonPress.mockResolvedValue({
    unregister: vi.fn().mockResolvedValue(undefined),
  });
  tauriMocks.exit.mockResolvedValue(undefined);
  tauriMocks.listen.mockResolvedValue(vi.fn());
  tauriMocks.getCurrentWindow.mockReturnValue({
    isFullscreen: vi.fn().mockResolvedValue(false),
    isMaximized: vi.fn().mockResolvedValue(false),
    isFocused: vi.fn().mockResolvedValue(true),
    setFullscreen: vi.fn().mockResolvedValue(undefined),
    onResized: vi.fn().mockResolvedValue(vi.fn()),
    onFocusChanged: vi.fn().mockResolvedValue(vi.fn()),
  });
  tauriMocks.getVersion.mockResolvedValue("0.3.6");
  tauriMocks.openUrl.mockResolvedValue(undefined);
  tauriMocks.relaunch.mockResolvedValue(undefined);
  tauriMocks.check.mockResolvedValue(null);
  tauriMocks.getCurrent.mockResolvedValue(null);
  tauriMocks.onOpenUrl.mockResolvedValue(vi.fn());
});

afterEach(cleanup);

// jsdom has no viewport observer. Use each component's eager-loading fallback.
Object.defineProperty(globalThis, "IntersectionObserver", {
  configurable: true,
  value: undefined,
});
