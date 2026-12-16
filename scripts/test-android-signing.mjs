import assert from "node:assert/strict";
import {
  addAndroidReleaseSigningConfiguration,
  escapePropertiesValue,
  normalizeSha256Fingerprint,
} from "./configure-android-signing.mjs";
import {
  expectedAndroidApkNames,
  parseAndroidPackageMetadata,
  parseSignerFingerprints,
} from "./verify-android-apks.mjs";

const gradle = [
  "import java.util.Properties",
  "plugins {",
  '    id("com.android.application")',
  "}",
  "android {",
  "    buildTypes {",
  '        getByName("debug") {}',
  '        getByName("release") {}',
  "    }",
  "}",
].join("\n");

const configured = addAndroidReleaseSigningConfiguration(gradle);
assert.match(configured, /create\("anime3rbRelease"\)/);
assert.match(configured, /signingConfig = signingConfigs\.getByName\("anime3rbRelease"\)/);
assert.equal(addAndroidReleaseSigningConfiguration(configured), configured);
assert.throws(
  () => addAndroidReleaseSigningConfiguration('android { buildTypes { getByName("debug") {} } }'),
  /expected Tauri release build type/,
);

assert.equal(
  escapePropertiesValue("a b:c=d#e!\\f"),
  "a\\ b\\:c\\=d\\#e\\!\\\\f",
);
assert.equal(normalizeSha256Fingerprint("aa:bb:01:23"), "AABB0123");
assert.deepEqual(expectedAndroidApkNames("0.9.2"), [
  "Kurogane_0.9.2_arm64-v8a.apk",
  "Kurogane_0.9.2_armeabi-v7a.apk",
  "Kurogane_0.9.2_x86.apk",
  "Kurogane_0.9.2_x86_64.apk",
]);
assert.deepEqual(
  parseAndroidPackageMetadata(
    "package: name='app.kurogane.player' versionCode='37' versionName='0.3.7' platformBuildVersionName='15'",
  ),
  { packageName: "app.kurogane.player", versionCode: "37", versionName: "0.3.7" },
);
assert.deepEqual(
  parseSignerFingerprints("Signer #1 certificate SHA-256 digest: " + "aa:".repeat(31) + "aa"),
  ["AA".repeat(32)],
);
assert.deepEqual(
  parseSignerFingerprints(
    "Signer #1 certificate SHA-256 digest: " + "aa:".repeat(31) + "aa\n" +
    "Signer #2 certificate SHA-256 digest: " + "bb:".repeat(31) + "bb",
  ),
  ["AA".repeat(32), "BB".repeat(32)],
);
assert.deepEqual(
  parseSignerFingerprints(
    "Number of signers: 1\n" +
    "V2 Signer: certificate DN: CN=Anime3rb\n" +
    "V2 Signer: certificate SHA-256 digest: " + "cc:".repeat(31) + "cc\n" +
    "V2 Signer: certificate SHA-1 digest: 4f:9f\n" +
    "V2 Signer: public key SHA-256 digest: 70:50\n",
  ),
  ["CC".repeat(32)],
);
assert.throws(
  () => parseSignerFingerprints("No signer information"),
  /No APK signing certificate was reported/,
);

console.log("Android production signing tests passed.");
