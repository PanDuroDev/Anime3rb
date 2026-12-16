import { access, copyFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sources = ["MainActivity.kt", "EpisodeDownloads.kt"];
const configPath = resolve(root, "src-tauri/tauri.conf.json");
const androidMain = resolve(root, "src-tauri/gen/android/app/src/main");

const config = JSON.parse(await readFile(configPath, "utf8"));
const identifier = config.identifier;

if (typeof identifier !== "string" || !/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(identifier)) {
  throw new Error(`Invalid Android application identifier: ${identifier}`);
}

try {
  await access(androidMain);
} catch {
  throw new Error("Android project is missing. Run 'npm run android:init' first.");
}

const destination = resolve(androidMain, "java", ...identifier.split("."));

await mkdir(destination, { recursive: true });
for (const name of sources) {
  await copyFile(resolve(root, "src-tauri/android", name), resolve(destination, name));
}

// Android copies an app's data to the person's Google account unless told not
// to. Here that is every profile's history, email and password hash, which the
// app promises to keep on the device. Settings has its own backup file.
const manifestPath = resolve(androidMain, "AndroidManifest.xml");
const manifest = await readFile(manifestPath, "utf8");
if (!/<application\b/.test(manifest)) throw new Error("The Android manifest has no <application>.");
await writeFile(manifestPath, manifest
  .replace(/\s+android:allowBackup="[^"]*"/g, "")
  .replace(/<application\b/, '<application android:allowBackup="false"'));

const iconsSource = resolve(root, "src-tauri/icons/android");
const resources = resolve(androidMain, "res");
await cp(iconsSource, resources, { recursive: true, force: true });

console.log(`Applied Android activity and episode downloads to ${destination}`);
console.log(`Applied Android launcher icons to ${resources}`);
