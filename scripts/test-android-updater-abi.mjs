import assert from "node:assert/strict";
import { parseSupportedAbis, selectCompatibleApk } from "../src/lib/android-updater-abi.js";
import { expectedAndroidApkNames } from "./verify-android-apks.mjs";

const asset = (name) => ({
  name,
  browser_download_url: `https://github.com/PanDuroDev/Anime3rb/releases/download/v1.0.0/${name}`,
});

const fixtures = [
  asset("app-armeabi-v7a-debug.apk"),
  asset("app-arm64-v8a-debug.apk"),
  asset("app-X86-debug.apk"),
  asset("app-X86_64-debug.apk"),
];

assert.deepEqual(
  parseSupportedAbis(" arm64-v8a, armeabi-v7a, arm64-v8a, riscv64 "),
  ["arm64-v8a", "armeabi-v7a"],
);
assert.deepEqual(parseSupportedAbis(["x86-64", "x86", "x86"]), ["x86_64", "x86"]);
assert.deepEqual(parseSupportedAbis(undefined), []);

assert.equal(
  selectCompatibleApk(fixtures, ["armeabi-v7a", "arm64-v8a"])?.name,
  "app-armeabi-v7a-debug.apk",
);
assert.equal(
  selectCompatibleApk(fixtures, ["arm64-v8a", "armeabi-v7a"])?.name,
  "app-arm64-v8a-debug.apk",
);
assert.equal(selectCompatibleApk(fixtures, ["x86_64", "x86"])?.name, "app-X86_64-debug.apk");
assert.equal(selectCompatibleApk(fixtures, ["x86"])?.name, "app-X86-debug.apk");

const withoutArm64 = fixtures.filter((item) => item.name !== "app-arm64-v8a-debug.apk");
assert.equal(selectCompatibleApk(withoutArm64, ["arm64-v8a"]), null);
assert.equal(selectCompatibleApk([asset("app-debug.apk")], ["arm64-v8a"]), null);
assert.equal(selectCompatibleApk([asset("app-arm64.apk")], ["arm64-v8a"]), null);
assert.equal(selectCompatibleApk([asset("app-universal-debug.apk")], ["arm64-v8a"])?.name, "app-universal-debug.apk");
assert.equal(selectCompatibleApk([asset("app-universal-debug.apk")], []), null);
assert.equal(
  selectCompatibleApk([{ name: "app-arm64-v8a-debug.apk" }], ["arm64-v8a"]),
  null,
);


const releaseFixtures = [
  asset("app-armeabi-v7a-release.apk"),
  asset("app-arm64-v8a-release.apk"),
  asset("app-x86-release.apk"),
  asset("app-x86_64-release.apk"),
];
assert.equal(
  selectCompatibleApk(releaseFixtures, ["arm64-v8a"])?.name,
  "app-arm64-v8a-release.apk",
);
assert.equal(
  selectCompatibleApk(releaseFixtures, ["armeabi-v7a"])?.name,
  "app-armeabi-v7a-release.apk",
);
assert.equal(selectCompatibleApk(releaseFixtures, ["x86"])?.name, "app-x86-release.apk");
assert.equal(
  selectCompatibleApk(releaseFixtures, ["x86_64"])?.name,
  "app-x86_64-release.apk",
);

// The published names carry the version. Versions already installed pick their
// APK with this same matcher, so a name it cannot read would end their updates.
const versionedFixtures = expectedAndroidApkNames("0.9.2").map(asset);
for (const abi of ["arm64-v8a", "armeabi-v7a", "x86", "x86_64"]) {
  assert.equal(selectCompatibleApk(versionedFixtures, [abi])?.name, `Anime3rb_0.9.2_${abi}.apk`);
}

console.log("Android updater ABI selection tests passed.");
