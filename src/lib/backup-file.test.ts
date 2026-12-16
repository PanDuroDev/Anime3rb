import { afterEach, expect, it, vi } from "vitest";

const dialog = vi.hoisted(() => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => dialog);
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { pickBackupFile, writeBackupFile } from "./backup-file";

afterEach(() => {
  Reflect.deleteProperty(window, "Anime3rbAndroid");
  dialog.open.mockReset();
  dialog.save.mockReset();
});

it("filters the desktop pickers to JSON backups", async () => {
  dialog.open.mockResolvedValue(null);
  dialog.save.mockResolvedValue(null);
  await pickBackupFile();
  await writeBackupFile("{}");
  expect(dialog.open.mock.calls[0][0].filters).toEqual([{ name: "Kurogane backup", extensions: ["json"] }]);
  expect(dialog.save.mock.calls[0][0].filters).toEqual([{ name: "Kurogane backup", extensions: ["json"] }]);
});

it("does not grey out backups on Android, where the filter becomes a MIME type", async () => {
  Object.defineProperty(window, "Anime3rbAndroid", { configurable: true, value: {} });
  dialog.open.mockResolvedValue("content://com.android.providers.downloads.documents/document/42");
  expect(await pickBackupFile()).toBe("content://com.android.providers.downloads.documents/document/42");
  expect(dialog.open.mock.calls[0][0].filters).toBeUndefined();
});
