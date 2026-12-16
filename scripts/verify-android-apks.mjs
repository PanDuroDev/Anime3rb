import { access, readFile, readdir } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const expectedAbis = ["arm64-v8a", "armeabi-v7a", "x86", "x86_64"];

export function normalizeSha256Fingerprint(value) {
  return String(value ?? "").replace(/[^a-f0-9]/gi, "").toUpperCase();
}

export function expectedAndroidApkNames(version) {
  return expectedAbis.map((abi) => "Anime3rb_" + version + "_" + abi + ".apk");
}

export function parseAndroidPackageMetadata(output) {
  const match = output.match(/^package:\s+name='([^']+)'\s+versionCode='([^']+)'\s+versionName='([^']+)'/m);
  if (!match) throw new Error("Could not read package identity and version from APK metadata.");
  return { packageName: match[1], versionCode: match[2], versionName: match[3] };
}

export function parseSignerFingerprints(output) {
  // apksigner prints "Signer #1 certificate ..." for v1 and
  // "V2 Signer: certificate ..." for v2/v3 signatures.
  const matches = [
    ...output.matchAll(/certificate SHA-256 digest:\s*([0-9a-f:]+)/gi),
  ];
  if (!matches.length) {
    throw new Error("No APK signing certificate was reported.\n" + output.trim());
  }
  return matches.map((match) => normalizeSha256Fingerprint(match[1]));
}

async function collectApks(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const paths = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return collectApks(path);
    return entry.isFile() && entry.name.toLowerCase().endsWith(".apk") ? [path] : [];
  }));
  return paths.flat();
}

function run(binary, args, description) {
  const result = spawnSync(binary, args, { encoding: "utf8", maxBuffer: 2 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    throw new Error(description + " failed for " + basename(args[args.length - 1]) + ".");
  }
  return (result.stdout ?? "") + "\n" + (result.stderr ?? "");
}

async function main() {
  const artifactRoot = resolve(repoRoot, process.argv[2] ?? "src-tauri/gen/android/app/build/outputs/apk");
  const version = process.env.VERSION;
  const expectedFingerprint = normalizeSha256Fingerprint(process.env.ANDROID_SIGNING_CERT_SHA256);
  if (!version) throw new Error("VERSION is required to verify Android APK metadata.");
  if (expectedFingerprint.length !== 64) {
    throw new Error("ANDROID_SIGNING_CERT_SHA256 must contain the pinned SHA-256 certificate fingerprint.");
  }

  const config = JSON.parse(await readFile(join(repoRoot, "src-tauri/tauri.conf.json"), "utf8"));
  const sdkRoot = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (!sdkRoot) throw new Error("ANDROID_HOME or ANDROID_SDK_ROOT is required for APK verification.");

  const buildToolsRoot = join(sdkRoot, "build-tools");
  const versions = (await readdir(buildToolsRoot)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  let aaptPath;
  let apksignerPath;
  for (const versionName of [...versions].reverse()) {
    const directory = join(buildToolsRoot, versionName);
    try {
      await access(join(directory, "aapt"));
      await access(join(directory, "apksigner"));
      aaptPath = join(directory, "aapt");
      apksignerPath = join(directory, "apksigner");
      break;
    } catch {
      continue;
    }
  }
  if (!aaptPath || !apksignerPath) throw new Error("Android build-tools aapt and apksigner binaries were not found.");

  const apks = await collectApks(artifactRoot);
  const expectedNames = expectedAndroidApkNames(version);
  const byName = new Map(apks.map((path) => [basename(path), path]));
  const missing = expectedNames.filter((name) => !byName.has(name));
  const unexpected = apks.map((path) => basename(path)).filter((name) => !expectedNames.includes(name));
  if (missing.length || unexpected.length || apks.length !== expectedNames.length) {
    throw new Error(
      "Android release APK set is incomplete or unexpected. Missing: " +
      (missing.join(", ") || "none") + "; unexpected: " + (unexpected.join(", ") || "none"),
    );
  }

  for (const name of expectedNames) {
    const apkPath = byName.get(name);
    const metadata = parseAndroidPackageMetadata(run(aaptPath, ["dump", "badging", apkPath], "aapt metadata inspection"));
    if (metadata.packageName !== config.identifier || metadata.versionName !== version) {
      throw new Error(
        name + " has package/version " + metadata.packageName + "/" + metadata.versionName +
        "; expected " + config.identifier + "/" + version + ".",
      );
    }

    const signatureOutput = run(
      apksignerPath,
      ["verify", "--verbose", "--print-certs", apkPath],
      "APK signature verification",
    );
    const fingerprints = parseSignerFingerprints(signatureOutput);
    if (fingerprints.some((fingerprint) => fingerprint !== expectedFingerprint)) {
      throw new Error(name + " was signed with a certificate different from the pinned production identity.");
    }
    console.log("Verified " + name + " | " + metadata.packageName + " | " + metadata.versionName);
  }
  console.log("All four Android release APKs are signed with the pinned production certificate.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Android APK verification failed.");
    process.exitCode = 1;
  });
}
