import { getVersion } from "@tauri-apps/api/app";
import { check } from "@tauri-apps/plugin-updater";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mockCheck = vi.mocked(check);
let update: typeof import("./update");

beforeEach(async () => {
  vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", maxTouchPoints: 0 });
  vi.resetModules();
  update = await import("./update");
  vi.mocked(getVersion).mockResolvedValue("0.9.1");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("treats a release without a build for this system as no update", async () => {
  mockCheck.mockRejectedValueOnce(
    "None of the fallback platforms `[\"darwin-aarch64-app\", \"darwin-aarch64\"]` were found in the response `platforms` object",
  );
  expect(await update.findUpdate()).toBeNull();
  mockCheck.mockRejectedValueOnce("the platform `darwin-aarch64` was not found in the response `platforms` object");
  expect(await update.findUpdate()).toBeNull();
  mockCheck.mockRejectedValueOnce("error sending request");
  await expect(update.findUpdate()).rejects.toBe("error sending request");
});

it("gives up on a download that stops receiving data", async () => {
  mockCheck.mockResolvedValueOnce({
    version: "0.9.2",
    body: "",
    download: (onEvent: (event: unknown) => void) => {
      onEvent({ event: "Started", data: { contentLength: 100 } });
      return new Promise(() => {});
    },
  } as never);
  const found = await update.findUpdate();
  vi.useFakeTimers();
  const failed = expect(found?.download?.(() => {})).rejects.toThrow(/download stopped/);
  await vi.advanceTimersByTimeAsync(update.DOWNLOAD_STALL_MS + 1);
  await failed;
});

it("words known failures plainly and keeps unknown ones", () => {
  expect(update.updateErrorText("error sending request for url")).toMatch(/Couldn't reach GitHub/);
  expect(update.updateErrorText(new Error("The signature verification failed"))).toMatch(/isn't signed/);
  expect(update.updateErrorText("Disk is full")).toBe("Disk is full");
});
