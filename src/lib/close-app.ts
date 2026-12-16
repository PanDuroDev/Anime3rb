import { isTauri } from "@tauri-apps/api/core";

/** Quits the app. Desktop and Android allow it through different plugins. */
export async function closeApp(): Promise<void> {
  if (!isTauri()) return;
  const { exit } = /Android/i.test(navigator.userAgent)
    ? await import("@tauri-apps/api/app")
    : await import("@tauri-apps/plugin-process");
  await exit(0);
}
