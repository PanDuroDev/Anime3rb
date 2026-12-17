import { access, copyFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sources = ["MainActivity.kt", "EpisodeDownloads.kt", "EpisodePage.kt", "MusicService.kt", "FloatingIsland.kt", "YtDlp.kt", "VoiceTyping.kt", "GoogleAccess.kt"];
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

const manifestPath = resolve(androidMain, "AndroidManifest.xml");
let manifest = await readFile(manifestPath, "utf8");
if (!/<application\b/.test(manifest)) throw new Error("The Android manifest has no <application>.");

// Android copies an app's data to the person's Google account unless told not
// to. Here that is every profile's history, email and password hash, which the
// app promises to keep on the device. Settings has its own backup file.
manifest = manifest
  .replace(/\s+android:allowBackup="[^"]*"/g, "")
  .replace(/<application\b/, '<application android:allowBackup="false"');

// Music that plays on with the app off the screen (MusicService.kt), and the
// microphone for typing by voice (VoiceTyping.kt).
const permissions = ["FOREGROUND_SERVICE", "FOREGROUND_SERVICE_MEDIA_PLAYBACK", "WAKE_LOCK", "SYSTEM_ALERT_WINDOW", "RECORD_AUDIO"]
  .map((name) => `android.permission.${name}`)
  .filter((name) => !manifest.includes(`"${name}"`))
  .map((name) => `    <uses-permission android:name="${name}" />\n`)
  .join("");
manifest = manifest.replace(/^[ \t]*<application\b/m, (tag) => permissions + tag);
if (!manifest.includes('".MusicService"') && !manifest.includes(`"${identifier}.MusicService"`)) {
  manifest = manifest.replace(/^[ \t]*<\/application>/m, (tag) =>
    `        <service android:name="${identifier}.MusicService" android:exported="false" android:foregroundServiceType="mediaPlayback" />\n${tag}`);
}
if (!manifest.includes("FOREGROUND_SERVICE_MEDIA_PLAYBACK") || !manifest.includes(".MusicService")) {
  throw new Error("The music service could not be added to AndroidManifest.xml.");
}
// Android 11 and later hide the phone's speech service from an app that does
// not say it uses one. Phones without a microphone can still install the app.
if (!manifest.includes("android.speech.RecognitionService")) {
  manifest = manifest.replace(/^[ \t]*<application\b/m, (tag) =>
    `    <uses-feature android:name="android.hardware.microphone" android:required="false" />
    <queries>
        <intent>
            <action android:name="android.speech.RecognitionService" />
        </intent>
    </queries>
${tag}`);
}
if (!manifest.includes("android.speech.RecognitionService") || !manifest.includes("RECORD_AUDIO")) {
  throw new Error("Typing by voice could not be added to AndroidManifest.xml.");
}
await writeFile(manifestPath, manifest);

// yt-dlp, in a Python packed into the app by Chaquopy (YtDlp.kt). Python 3.11
// is the last with 32-bit phones; building needs the same one on the PATH.
const YTDLP_VERSION = "2026.12.12";
const gradle = resolve(root, "src-tauri/gen/android");
async function addTo(path, marker, anchor, addition) {
  const text = await readFile(path, "utf8");
  if (text.includes(marker)) return;
  if (!anchor.test(text)) throw new Error(`${path} has changed: yt-dlp could not be changed.`);
  await writeFile(path, text.replace(anchor, (found) => found + addition));
}
await addTo(resolve(gradle, "build.gradle.kts"), "com.chaquo.python", /classpath\("com\.android\.tools\.build:gradle:[^"]+"\)/,
  '\n        classpath("com.chaquo.python:gradle:17.2.0")');
const appGradle = resolve(gradle, "app/build.gradle.kts");
await addTo(appGradle, 'id("com.chaquo.python")', /id\("rust"\)/, '\n    id("com.chaquo.python")');
await addTo(appGradle, "chaquopy {", /\nrust \{[^}]*\}\n/, `
chaquopy {
    defaultConfig {
        version = "3.11"
        pip {
            install("yt-dlp==${YTDLP_VERSION}")
        }
    }
}
`);
// Sign-in for the copy in the person's Google Drive (GoogleAccess.kt).
await addTo(appGradle, "play-services-auth", /\ndependencies \{/, '\n    implementation("com.google.android.gms:play-services-auth:21.4.0")');
await mkdir(resolve(androidMain, "python"), { recursive: true });
await copyFile(resolve(root, "src-tauri/android/kurogane_ytdlp.py"), resolve(androidMain, "python/kurogane_ytdlp.py"));

const iconsSource = resolve(root, "src-tauri/icons/android");
const resources = resolve(androidMain, "res");
await cp(iconsSource, resources, { recursive: true, force: true });

// The app's own icons for the island and the media controls.
const icons = await readFile(resolve(root, "src/lib/icons.ts"), "utf8");
await mkdir(resolve(resources, "drawable"), { recursive: true });
for (const name of ["music", "play", "pause", "skip-previous", "skip-next", "shuffle", "repeat", "repeat-one"]) {
  const line = icons.split(/\r?\n/).find((text) => text.trim().startsWith(`"${name}":`));
  const body = line ? JSON.parse(`{${line.trim().replace(/,$/, "")}}`)[name] : "";
  const paths = [...body.matchAll(/ d="([^"]+)"/g)].map(([, path]) => path);
  if (!paths.length || paths.length !== body.split("<path").length - 1) throw new Error(`The ${name} icon has no usable path.`);
  await writeFile(resolve(resources, "drawable", `ic_music_${name.replaceAll("-", "_")}.xml`), [
    '<vector xmlns:android="http://schemas.android.com/apk/res/android"',
    '    android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">',
    ...paths.map((path) => `    <path android:fillColor="#FFFFFFFF" android:pathData="${path}" />`),
    "</vector>",
    "",
  ].join("\n"));
}

console.log(`Applied Android activity, episode downloads and music service to ${destination}`);
console.log(`Applied Android launcher icons to ${resources}`);
