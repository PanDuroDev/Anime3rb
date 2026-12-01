import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";

/**
 * The native pickers return paths only. Reading and writing goes through two
 * small commands so the app does not need a filesystem scope.
 */
export async function pickBackupFile(): Promise<string | null> {
  const path = await open({
    multiple: false,
    directory: false,
    title: "Import Anime3rb backup",
    filters: [{ name: "Anime3rb backup", extensions: ["json"] }],
  });
  return typeof path === "string" ? path : null;
}

export async function writeBackupFile(contents: string): Promise<boolean> {
  const path = await save({
    title: "Export Anime3rb backup",
    defaultPath: "anime3rb-backup.json",
    filters: [{ name: "Anime3rb backup", extensions: ["json"] }],
  });
  if (!path) return false;
  await invoke("backup_write", { path, contents });
  return true;
}

export function readBackupFile(path: string): Promise<string> {
  return invoke<string>("backup_read", { path });
}
