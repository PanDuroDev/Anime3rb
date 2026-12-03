import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";

const images = [
  { path: "src-tauri/nsis/header.bmp", width: 150, height: 57 },
  { path: "src-tauri/nsis/sidebar.bmp", width: 164, height: 314 },
];

for (const image of images) {
  const data = await readFile(image.path);
  assert.equal(data.toString("ascii", 0, 2), "BM", `${image.path} must be a bitmap`);
  assert.equal(data.readUInt32LE(14), 40, `${image.path} must use a BITMAPINFOHEADER`);
  assert.equal(data.readInt32LE(18), image.width, `${image.path} width`);
  assert.equal(data.readInt32LE(22), image.height, `${image.path} height`);
  assert.equal(data.readUInt16LE(28), 24, `${image.path} must be 24-bit`);
  const rowSize = Math.ceil((image.width * 3) / 4) * 4;
  assert.equal(data.length, 54 + rowSize * image.height, `${image.path} byte size`);
}

const config = JSON.parse(await readFile("src-tauri/tauri.conf.json", "utf8"));
const mainWindow = config.app?.windows?.[0];
assert.equal(mainWindow?.decorations, false, "the app draws its own title bar");
const capabilities = JSON.parse(await readFile("src-tauri/capabilities/default.json", "utf8"));
assert.ok(
  capabilities.permissions?.includes("core:window:allow-start-dragging"),
  "the frameless title bar needs start-dragging",
);
const nsis = config.bundle?.windows?.nsis;
assert.ok(nsis, "bundle.windows.nsis must configure the installer branding");
assert.equal(nsis.headerImage, "nsis/header.bmp");
assert.equal(nsis.uninstallerHeaderImage, "nsis/header.bmp");
assert.equal(nsis.sidebarImage, "nsis/sidebar.bmp");
assert.equal(nsis.installerIcon, "icons/icon.ico");
assert.equal(nsis.uninstallerIcon, "icons/icon.ico");

for (const file of [nsis.headerImage, nsis.sidebarImage, nsis.installerIcon]) {
  await stat(`src-tauri/${file}`);
}

assert.equal(nsis.template, "nsis/installer.nsi", "the app must build its own setup window");
const template = await readFile(`src-tauri/${nsis.template}`, "utf8");
for (const token of ["--setup", "--payload", "--silent", "--launch", "/UPDATE", "/P", "ExecWait"]) {
  assert.ok(template.includes(token), `installer template must forward ${token}`);
}
assert.ok(!template.includes("${If} ${Silent}"), "a silent NSIS bootstrapper must not force silent app setup");

console.log("Installer art and NSIS branding checks passed.");
