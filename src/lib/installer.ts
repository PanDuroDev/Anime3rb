import { invoke, isTauri } from "@tauri-apps/api/core";

export type InstallerMode = "app" | "setup" | "uninstall";

export type InstallerInfo = {
  mode: InstallerMode;
  version: string;
  defaultDir: string;
  installedDir: string | null;
  payloadDir: string | null;
  silent: boolean;
};

export type InstallProgress = {
  stage: string;
  percent: number;
  label: string;
};

/** Reads the launch mode. Null outside Tauri, which means the normal app. */
export async function installerInfo(): Promise<InstallerInfo | null> {
  if (!isTauri()) return null;
  try {
    return await invoke<InstallerInfo>("installer_info");
  } catch {
    return null;
  }
}

export async function installApp(options: {
  dir: string;
  desktopShortcut: boolean;
  launch: boolean;
}): Promise<void> {
  await invoke("installer_install", { options });
}

export async function uninstallApp(removeData: boolean): Promise<void> {
  await invoke("installer_uninstall", { removeData });
}

export async function closeInstaller(): Promise<void> {
  await invoke("installer_close");
}

export async function pickInstallDir(current: string): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({
    directory: true,
    defaultPath: current,
    title: "Choose install folder",
  });
  return typeof picked === "string" ? picked : null;
}
