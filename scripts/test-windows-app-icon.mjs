import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tauriRoot = resolve(root, "src-tauri");

const config = JSON.parse(
  await readFile(resolve(tauriRoot, "tauri.conf.json"), "utf8")
);
const iconPath = config.bundle?.icon?.find(
  (entry) => typeof entry === "string" && entry.toLowerCase().endsWith(".ico")
);

if (!iconPath) {
  throw new Error("Tauri bundle.icon must include a Windows .ico file.");
}

const normalizedIconPath = iconPath.replaceAll("\\", "/");
const buildScript = await readFile(resolve(tauriRoot, "build.rs"), "utf8");
const rerunDirective = `cargo:rerun-if-changed=${normalizedIconPath}`;

if (!buildScript.includes(rerunDirective)) {
  throw new Error(
    `src-tauri/build.rs must track the configured Windows icon with: ${rerunDirective}`
  );
}

const icon = await readFile(resolve(tauriRoot, iconPath));
if (icon.length < 22) {
  throw new Error(`Windows icon is unexpectedly small: ${iconPath}`);
}

const reserved = icon.readUInt16LE(0);
const imageType = icon.readUInt16LE(2);
const imageCount = icon.readUInt16LE(4);
const directoryEnd = 6 + imageCount * 16;

if (reserved !== 0 || imageType !== 1 || imageCount < 1 || directoryEnd > icon.length) {
  throw new Error(`Invalid Windows ICO header or directory: ${iconPath}`);
}

let hasLargeImage = false;
for (let index = 0; index < imageCount; index += 1) {
  const entryOffset = 6 + index * 16;
  const width = icon[entryOffset] || 256;
  const height = icon[entryOffset + 1] || 256;
  const imageSize = icon.readUInt32LE(entryOffset + 8);
  const imageOffset = icon.readUInt32LE(entryOffset + 12);

  if (imageSize < 1 || imageOffset < directoryEnd || imageOffset + imageSize > icon.length) {
    throw new Error(`Invalid ICO image entry ${index} in ${iconPath}`);
  }

  if (width >= 128 && height >= 128) {
    hasLargeImage = true;
  }
}

if (!hasLargeImage) {
  throw new Error(`Windows ICO must contain an image of at least 128x128: ${iconPath}`);
}

console.log(
  `Windows executable icon is configured and tracked for Cargo rebuilds: ${iconPath} (${imageCount} image sizes).`
);
