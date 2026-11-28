const SUPPORTED_ABIS = new Set([
  "arm64-v8a",
  "armeabi-v7a",
  "x86",
  "x86_64",
]);

const ABI_ALIASES = new Map([["x86-64", "x86_64"]]);
const APK_ABI_PATTERN = /(?:^|[-_])(arm64[-_]v8a|armeabi[-_]v7a|x86[-_]64|x86)(?=[-_]|\\.apk$)/i;
const UNIVERSAL_APK_PATTERN = /(?:^|[-_])universal(?=[-_]|\\.apk$)/i;

export function parseSupportedAbis(value) {
  const candidates = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];
  const seen = new Set();

  return candidates.flatMap((candidate) => {
    if (typeof candidate !== "string") return [];
    const normalized = candidate.trim().toLowerCase();
    const abi = ABI_ALIASES.get(normalized) ?? normalized;
    if (!SUPPORTED_ABIS.has(abi) || seen.has(abi)) return [];
    seen.add(abi);
    return [abi];
  });
}

function apkAbi(name) {
  if (!/\\.apk$/i.test(name)) return null;
  const match = APK_ABI_PATTERN.exec(name);
  if (!match) return null;
  const normalized = match[1].toLowerCase().replace(/_/g, "-");
  return normalized === "x86-64" ? "x86_64" : normalized;
}

function isUniversalApk(name) {
  return /\\.apk$/i.test(name) && UNIVERSAL_APK_PATTERN.test(name);
}

export function selectCompatibleApk(assets, supportedAbis) {
  if (!Array.isArray(assets) || !Array.isArray(supportedAbis) || supportedAbis.length === 0) {
    return null;
  }

  const candidates = assets.filter(
    (asset) =>
      asset &&
      typeof asset.name === "string" &&
      typeof asset.browser_download_url === "string" &&
      asset.browser_download_url.length > 0 &&
      /\\.apk$/i.test(asset.name),
  );

  for (const abi of supportedAbis) {
    const match = candidates.find((asset) => apkAbi(asset.name) === abi);
    if (match) return match;
  }

  // A universal APK is safe only after the device reports at least one supported ABI.
  return candidates.find((asset) => isUniversalApk(asset.name)) ?? null;
}
