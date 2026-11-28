export type AndroidAbi = "arm64-v8a" | "armeabi-v7a" | "x86" | "x86_64";

export type AndroidReleaseAsset = {
  name: string;
  browser_download_url: string;
};

export function parseSupportedAbis(
  value: string | readonly string[] | null | undefined,
): AndroidAbi[];

export function selectCompatibleApk<T extends AndroidReleaseAsset>(
  assets: readonly T[] | null | undefined,
  supportedAbis: readonly AndroidAbi[],
): T | null;
