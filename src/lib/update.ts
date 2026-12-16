import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import { parseSupportedAbis, selectCompatibleApk } from "./android-updater-abi.js";

const RELEASE_API = "https://api.github.com/repos/PanDuroDev/Kurogane/releases/latest";
const ANDROID = /Android/i.test(navigator.userAgent);
const WINDOWS = /Windows/i.test(navigator.userAgent);
const IOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (/Macintosh/i.test(navigator.userAgent) && (navigator.maxTouchPoints || 0) > 1);
const MACOS = !IOS && /Macintosh|Mac OS X/i.test(navigator.userAgent);
const LINUX = !ANDROID && /Linux|X11/i.test(navigator.userAgent);

export type DownloadProgress = {
  downloadedBytes: number;
  totalBytes: number | null;
  finished: boolean;
};

export type PendingUpdate = {
  version: string;
  /** Version currently installed, shown next to the available one. */
  currentVersion: string;
  /** Release notes, plain text as published on GitHub. */
  notes?: string;
  /** Download size in bytes when the release API reports it. */
  size?: number | null;
  /** True when the update is an APK that installs through the system browser. */
  external?: boolean;
  install: (onProgress: (progress: DownloadProgress) => void) => Promise<void>;
};

type Release = {
  tag_name?: string;
  body?: string;
  assets?: { name: string; browser_download_url: string; size?: number }[];
};

export const formatBytes = (bytes: number) =>
  bytes < 1024
    ? `${Math.max(0, Math.round(bytes))} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export async function findUpdate(): Promise<PendingUpdate | null> {
  if (ANDROID) return androidUpdate();
  if (IOS) return iosUpdate();
  // Releases ship updater bundles for Windows, macOS and Linux.
  if (!WINDOWS && !MACOS && !LINUX) return null;

  const [update, currentVersion] = await Promise.all([check(), getVersion()]);
  if (!update) return null;
  return {
    version: update.version,
    currentVersion,
    notes: update.body?.trim() || undefined,
    install: async (onProgress) => {
      let totalBytes: number | null = null;
      let downloadedBytes = 0;
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          const contentLength = event.data.contentLength;
          totalBytes =
            typeof contentLength === "number" && Number.isFinite(contentLength) && contentLength > 0
              ? contentLength
              : null;
          downloadedBytes = 0;
          onProgress({ downloadedBytes, totalBytes, finished: false });
        } else if (event.event === "Progress") {
          downloadedBytes += Math.max(0, event.data.chunkLength);
          onProgress({ downloadedBytes, totalBytes, finished: false });
        } else {
          const finalTotal = totalBytes ?? downloadedBytes;
          onProgress({
            downloadedBytes: Math.max(downloadedBytes, finalTotal),
            totalBytes: finalTotal,
            finished: true,
          });
        }
      });
      // Windows exits the app and the installer restarts it; other platforms need a manual relaunch.
      if (!WINDOWS) await relaunch();
    },
  };
}

// The updater plugin is desktop-only, so Android compares the release tag and opens a compatible APK.
async function androidUpdate(): Promise<PendingUpdate | null> {
  const [current, response] = await Promise.all([
    getVersion(),
    fetch(RELEASE_API, { headers: { accept: "application/vnd.github+json" } }),
  ]);
  // A failed check (rate limit, outage) must not read as "You're up to date".
  if (!response.ok) throw new Error(`Could not reach GitHub releases (HTTP ${response.status}).`);

  const release = (await response.json()) as Release;
  const version = (release.tag_name || "").replace(/^v/, "");
  if (!version || !isNewer(version, current)) return null;

  const bridge = (
    window as Window & {
      Anime3rbAndroid?: {
        getSupportedAbis?: () => string;
      };
    }
  ).Anime3rbAndroid;
  const supportedAbis = parseSupportedAbis(bridge?.getSupportedAbis?.());

  if (supportedAbis.length === 0) {
    throw new Error(
      "This app could not read the device's supported Android ABIs. No APK was selected. Install a release APK manually once to enable ABI-aware update checks.",
    );
  }

  const apk = selectCompatibleApk(release.assets, supportedAbis);
  if (!apk) {
    throw new Error(
      `No APK in release ${version} matches this device's supported ABI(s): ${supportedAbis.join(", ")}. No APK was selected.`,
    );
  }

  return {
    version,
    currentVersion: current,
    notes: release.body?.trim() || undefined,
    size: typeof apk.size === "number" ? apk.size : null,
    external: true,
    install: async () => {
      await openUrl(apk.browser_download_url);
    },
  };
}

// iOS has no in-app updater: the new IPA opens in the browser for the
// sideloading app (AltStore, Sideloadly) to install.
async function iosUpdate(): Promise<PendingUpdate | null> {
  const [current, response] = await Promise.all([
    getVersion(),
    fetch(RELEASE_API, { headers: { accept: "application/vnd.github+json" } }),
  ]);
  if (!response.ok) throw new Error(`Could not reach GitHub releases (HTTP ${response.status}).`);
  const release = (await response.json()) as Release;
  const version = (release.tag_name || "").replace(/^v/, "");
  if (!version || !isNewer(version, current)) return null;
  const ipa = release.assets?.find((asset) => asset.name.toLowerCase().endsWith(".ipa"));
  if (!ipa) return null;
  return {
    version,
    currentVersion: current,
    notes: release.body?.trim() || undefined,
    size: typeof ipa.size === "number" ? ipa.size : null,
    external: true,
    install: async () => {
      await openUrl(ipa.browser_download_url);
    },
  };
}

const isNewer = (candidate: string, current: string) => {
  const next = candidate.split(".").map(Number);
  const now = current.split(".").map(Number);
  for (let i = 0; i < Math.max(next.length, now.length); i++) {
    const diff = (next[i] || 0) - (now[i] || 0);
    if (diff) return diff > 0;
  }
  return false;
};
