import { access, copyFile, cp, mkdir, readFile } from "node:fs/promises";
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

const iconsSource = resolve(root, "src-tauri/icons/android");
const resources = resolve(androidMain, "res");
await cp(iconsSource, resources, { recursive: true, force: true });

console.log(`Applied Android activity and episode downloads to ${destination}`);
console.log(`Applied Android launcher icons to ${resources}`);
