import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import { parseSupportedAbis, selectCompatibleApk } from "./android-updater-abi.js";
import { errorText } from "./text.ts";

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
  /** True when the update is a file (APK, IPA) that the system browser downloads. */
  external?: boolean;
  /** Fetches and verifies the update without touching the running app. Absent when external. */
  download?: (onProgress: (progress: DownloadProgress) => void) => Promise<void>;
  /** Installs what was downloaded and restarts, or opens the file in the browser when external. */
  install: () => Promise<void>;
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

/** How long a check may take before it counts as failed. */
const CHECK_TIMEOUT_MS = 20_000;
/** A download that receives nothing for this long has stopped. */
export const DOWNLOAD_STALL_MS = 60_000;

// The updater plugin's words for a platform missing from latest.json.
const NO_BUILD = /not found in the response `platforms` object|platforms .* were found in the response/i;

/** An update that failed its signature check must never be installed. */
export const isSignatureError = (message: string) => /signature|\b(?:un)?signed\b/i.test(message);

/** Says what went wrong in plain words; an unknown cause is shown as it is. */
export function updateErrorText(cause: unknown): string {
  const message = (cause instanceof Error ? cause.message : String(cause ?? "")).trim();
  if (isSignatureError(message)) {
    return "This update isn't signed by Kurogane, so it was not installed.";
  }
  if (/\b(?:403|429)\b|rate limit/i.test(message)) {
    return "GitHub is limiting requests from this network. Try again later.";
  }
  if (/timed? ?out|aborted/i.test(message)) return "GitHub took too long to answer. Try again.";
  if (/error sending request|failed to fetch|load failed|network ?error|\bdns\b|connect error|connection (?:refused|reset|closed|failed)/i.test(message)) {
    return "Couldn't reach GitHub. Check your connection and try again.";
  }
  if (/valid release JSON|HTTP [45]\d\d/i.test(message)) return "GitHub couldn't answer the update check. Try again later.";
  if (/authentication failed|cancell?ed/i.test(message)) return "The installation was cancelled.";
  return message || "Something went wrong with the update.";
}

export async function findUpdate(): Promise<PendingUpdate | null> {
  if (ANDROID) return androidUpdate();
  if (IOS) return iosUpdate();
  // Releases ship updater bundles for Windows, macOS and Linux.
  if (!WINDOWS && !MACOS && !LINUX) return null;

  const [update, currentVersion] = await Promise.all([
    check({ timeout: CHECK_TIMEOUT_MS }).catch((cause: unknown) => {
      // A release without a build for this system has nothing to offer here.
      if (NO_BUILD.test(errorText(cause))) return null;
      throw cause;
    }),
    getVersion(),
  ]);
  if (!update) return null;
  return {
    version: update.version,
    currentVersion,
    notes: update.body?.trim() || undefined,
    download: (onProgress) => new Promise<void>((resolve, reject) => {
      let totalBytes: number | null = null;
      let downloadedBytes = 0;
      let stall: ReturnType<typeof setTimeout> | undefined;
      const alive = () => {
        clearTimeout(stall);
        stall = setTimeout(
          () => reject(new Error("The download stopped. Check your connection and try again.")),
          DOWNLOAD_STALL_MS,
        );
      };
      alive();
      update.download((event) => {
        alive();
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
      }).then(resolve, reject).finally(() => clearTimeout(stall));
    }),
    install: async () => {
      await update.install();
      // Windows exits the app and the installer restarts it; other platforms need a manual relaunch.
      if (!WINDOWS) await relaunch();
    },
  };
}

/** The latest GitHub release when it is newer than this app, or null. */
async function newerRelease(): Promise<{ release: Release; version: string; currentVersion: string } | null> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), CHECK_TIMEOUT_MS);
  try {
    const [currentVersion, response] = await Promise.all([
      getVersion(),
      fetch(RELEASE_API, { headers: { accept: "application/vnd.github+json" }, signal: abort.signal }),
    ]);
    // A failed check (rate limit, outage) must not read as "You're up to date".
    if (!response.ok) throw new Error(`Could not reach GitHub releases (HTTP ${response.status}).`);
    const release = (await response.json()) as Release;
    const version = (release.tag_name || "").replace(/^v/, "");
    return version && isNewer(version, currentVersion) ? { release, version, currentVersion } : null;
  } finally {
    clearTimeout(timer);
  }
}

const externalUpdate = (
  { release, version, currentVersion }: { release: Release; version: string; currentVersion: string },
  file: { browser_download_url: string; size?: number },
): PendingUpdate => ({
  version,
  currentVersion,
  notes: release.body?.trim() || undefined,
  size: typeof file.size === "number" ? file.size : null,
  external: true,
  install: () => openUrl(file.browser_download_url),
});

// The updater plugin is desktop-only, so Android compares the release tag and opens a compatible APK.
async function androidUpdate(): Promise<PendingUpdate | null> {
  const found = await newerRelease();
  if (!found) return null;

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

  const apk = selectCompatibleApk(found.release.assets, supportedAbis);
  if (!apk) {
    throw new Error(
      `No APK in release ${found.version} matches this device's supported ABI(s): ${supportedAbis.join(", ")}. No APK was selected.`,
    );
  }
  return externalUpdate(found, apk);
}

// iOS has no in-app updater: the new IPA opens in the browser for the
// sideloading app (AltStore, Sideloadly) to install.
async function iosUpdate(): Promise<PendingUpdate | null> {
  const found = await newerRelease();
  const ipa = found?.release.assets?.find((asset) => asset.name.toLowerCase().endsWith(".ipa"));
  return found && ipa ? externalUpdate(found, ipa) : null;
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
