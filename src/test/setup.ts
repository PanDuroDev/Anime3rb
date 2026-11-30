import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { resetTauriMocks, tauriMocks } from "./mocks/tauri";

vi.mock("@tauri-apps/api/core", () => ({ invoke: tauriMocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: tauriMocks.listen }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: tauriMocks.getCurrentWindow,
}));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: tauriMocks.getVersion }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: tauriMocks.openUrl }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: tauriMocks.relaunch }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: tauriMocks.check }));

beforeEach(resetTauriMocks);
afterEach(cleanup);

Object.defineProperty(globalThis, "IntersectionObserver", {
  configurable: true,
  value: undefined,
});
