import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [packageText, cargo, tauriText, capabilityText, rustLib, app] = await Promise.all([
  readFile(new URL("../package.json", import.meta.url), "utf8"),
  readFile(new URL("../src-tauri/Cargo.toml", import.meta.url), "utf8"),
  readFile(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"),
  readFile(new URL("../src-tauri/capabilities/default.json", import.meta.url), "utf8"),
  readFile(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8"),
  readFile(new URL("../src/App.tsx", import.meta.url), "utf8"),
]);

const packageJson = JSON.parse(packageText);
const tauriConfig = JSON.parse(tauriText);
const capability = JSON.parse(capabilityText);

assert.equal(packageJson.dependencies["@tauri-apps/plugin-deep-link"], "^2.6.3");
assert.equal(packageJson.dependencies["@tauri-apps/api"], "^2.13.0");
assert.match(cargo, /tauri\s*=\s*\{\s*version\s*=\s*"2\.13\.0"/);
assert.match(cargo, /tauri-build\s*=\s*\{\s*version\s*=\s*"2\.8\.0"/);
assert.match(cargo, /^tauri-plugin-deep-link\s*=\s*"2\.6\.3"$/m);
assert.match(cargo, /^tauri-plugin-single-instance\s*=\s*\{\s*version\s*=\s*"2\.5\.5",\s*features\s*=\s*\["deep-link"\]\s*\}$/m);
assert.deepEqual(tauriConfig.plugins["deep-link"].desktop.schemes, ["anime3rb"]);
assert.deepEqual(tauriConfig.plugins["deep-link"].mobile, [
  { scheme: ["anime3rb"], appLink: false },
]);
assert.ok(capability.permissions.includes("core:event:default"));
assert.ok(capability.permissions.includes("deep-link:default"));
assert.ok(rustLib.indexOf("tauri_plugin_single_instance::init") < rustLib.indexOf("tauri_plugin_deep_link::init"));
assert.ok(app.includes("onOpenUrl"));
assert.ok(app.includes("getCurrent"));

console.log("Deep-link configuration, platform registrations, and runtime handlers are consistent.");
