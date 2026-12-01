import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function normalizeSha256Fingerprint(value) {
  return String(value ?? "").replace(/[^a-f0-9]/gi, "").toUpperCase();
}

export function escapePropertiesValue(value) {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/\t/g, "\\t")
    .replace(/\f/g, "\\f")
    .replace(/ /g, "\\ ")
    .replace(/:/g, "\\:")
    .replace(/=/g, "\\=")
    .replace(/#/g, "\\#")
    .replace(/!/g, "\\!");
}

export function addAndroidReleaseSigningConfiguration(source) {
  const marker = "// Anime3rb production APK signing";
  if (source.includes(marker)) return source;

  if (!/\bandroid\s*\{/.test(source) ||
      !/buildTypes\s*\{[\s\S]*?getByName\(["']release["']\)/.test(source)) {
    throw new Error("Generated Android app/build.gradle.kts does not contain the expected Tauri release build type.");
  }

  const block = [
    marker,
    "android {",
    "    signingConfigs {",
    '        create("anime3rbRelease") {',
    '            val propertiesFile = rootProject.file("keystore.properties")',
    '            if (!propertiesFile.isFile) {',
    '                throw GradleException("Android production keystore.properties is missing")',
    "            }",
    "            val properties = Properties()",
    "            propertiesFile.inputStream().use { properties.load(it) }",
    '            keyAlias = properties.getProperty("keyAlias")',
    '                ?: throw GradleException("Android release keyAlias is missing")',
    '            keyPassword = properties.getProperty("password")',
    '                ?: throw GradleException("Android release password is missing")',
    '            storeFile = file(properties.getProperty("storeFile")',
    '                ?: throw GradleException("Android release storeFile is missing"))',
    '            storePassword = properties.getProperty("password")',
    '                ?: throw GradleException("Android release store password is missing")',
    "        }",
    "    }",
    "    buildTypes {",
    '        getByName("release") {',
    '            signingConfig = signingConfigs.getByName("anime3rbRelease")',
    "        }",
    "    }",
    "}",
  ].join("\n");

  return source.trimEnd() + "\n\n" + block + "\n";
}

function requiredEnvironment(name) {
  const value = process.env[name];
  if (!value) throw new Error("Required Android release signing setting is missing: " + name);
  return value;
}

async function main() {
  const encodedKeystore = requiredEnvironment("ANDROID_KEY_BASE64").replace(/\s+/g, "");
  const password = requiredEnvironment("ANDROID_KEY_PASSWORD");
  const alias = requiredEnvironment("ANDROID_KEY_ALIAS");
  const expectedFingerprint = normalizeSha256Fingerprint(
    requiredEnvironment("ANDROID_SIGNING_CERT_SHA256"),
  );
  const keystorePath = process.env.ANDROID_KEYSTORE_PATH;

  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encodedKeystore)) {
    throw new Error("ANDROID_KEY_BASE64 is not valid base64.");
  }
  if (!encodedKeystore || !password || /[\r\n]/.test(password)) {
    throw new Error("Android keystore data and a single-line password are required.");
  }
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(alias)) {
    throw new Error("ANDROID_KEY_ALIAS contains unsupported characters.");
  }
  if (expectedFingerprint.length !== 64) {
    throw new Error("ANDROID_SIGNING_CERT_SHA256 must contain one SHA-256 certificate fingerprint.");
  }
  if (!keystorePath || !isAbsolute(keystorePath)) {
    throw new Error("ANDROID_KEYSTORE_PATH must be an absolute runner-temporary path.");
  }

  const keystore = Buffer.from(encodedKeystore, "base64");
  if (keystore.length === 0) throw new Error("The decoded Android keystore is empty.");

  await mkdir(dirname(keystorePath), { recursive: true });
  await writeFile(keystorePath, keystore, { mode: 0o600 });

  const keytool = spawnSync(
    "keytool",
    [
      "-list",
      "-v",
      "-keystore", keystorePath,
      "-alias", alias,
      "-storepass:env", "ANDROID_KEY_PASSWORD",
    ],
    { encoding: "utf8", env: process.env, maxBuffer: 1024 * 1024 },
  );
  if (keytool.error || keytool.status !== 0) {
    throw new Error("The Android keystore could not be opened with the configured alias and password.");
  }

  const keytoolOutput = (keytool.stdout ?? "") + "\n" + (keytool.stderr ?? "");
  const fingerprintMatch = keytoolOutput.match(/^\s*SHA256:\s*([0-9a-f:]+)\s*$/im);
  const actualFingerprint = normalizeSha256Fingerprint(fingerprintMatch?.[1]);
  if (!actualFingerprint || actualFingerprint !== expectedFingerprint) {
    throw new Error("The Android keystore certificate does not match ANDROID_SIGNING_CERT_SHA256.");
  }

  const androidProject = join(repoRoot, "src-tauri", "gen", "android");
  const gradlePath = join(androidProject, "app", "build.gradle.kts");
  const propertiesPath = join(androidProject, "keystore.properties");
  const gradleSource = await readFile(gradlePath, "utf8");
  const configuredGradle = addAndroidReleaseSigningConfiguration(gradleSource);

  const properties = [
    "keyAlias=" + escapePropertiesValue(alias),
    "password=" + escapePropertiesValue(password),
    "storeFile=" + escapePropertiesValue(keystorePath),
    "",
  ].join("\n");
  await writeFile(propertiesPath, properties, { encoding: "utf8", mode: 0o600 });
  if (configuredGradle !== gradleSource) {
    await writeFile(gradlePath, configuredGradle, "utf8");
  }
  await access(keystorePath);

  console.log("Configured Android release signing and verified its pinned certificate fingerprint.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Android release signing setup failed.");
    process.exitCode = 1;
  });
}
