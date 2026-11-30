import { vi } from "vitest";

export const tauriMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  getCurrentWindow: vi.fn(),
  getVersion: vi.fn(),
  openUrl: vi.fn(),
  relaunch: vi.fn(),
  check: vi.fn(),
}));

export function resetTauriMocks() {
  vi.resetAllMocks();

  tauriMocks.invoke.mockRejectedValue(
    new Error("Unexpected Tauri invoke in a component test."),
  );
  tauriMocks.listen.mockResolvedValue(vi.fn());
  tauriMocks.getCurrentWindow.mockReturnValue({
    setFullscreen: vi.fn().mockResolvedValue(undefined),
  } as never);
  tauriMocks.getVersion.mockResolvedValue("0.3.6");
  tauriMocks.openUrl.mockResolvedValue(undefined);
  tauriMocks.relaunch.mockResolvedValue(undefined);
  tauriMocks.check.mockResolvedValue(null);
}
