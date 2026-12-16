import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const dir = "dist";
const version = process.env.VERSION;
const notes = process.env.NOTES || "";

// download-artifact keeps the bundle folders (nsis/, msi/), so look through them.
const walk = (path) =>
  readdirSync(path).flatMap((name) => {
    const child = join(path, name);
    return statSync(child).isDirectory() ? walk(child) : [child];
  });

const files = walk(dir);
const findFile = (suffix) => files.find((file) => file.toLowerCase().endsWith(suffix));
const nsisInstaller = findFile(".exe");
const msiInstaller = findFile(".msi");
const siblingSignature = (installer) =>
  installer && files.find((file) => file.toLowerCase() === `${installer}.sig`.toLowerCase());
const nsisSignature = siblingSignature(nsisInstaller);
const msiSignature = siblingSignature(msiInstaller);

if (!version || !nsisInstaller || !nsisSignature || !msiInstaller || !msiSignature) {
  console.error("latest.json needs VERSION plus the NSIS and MSI installers and their .sig files", {
    version,
    files,
  });
  process.exit(1);
}

const expectedInstallerPrefix = `Kurogane_${version}_`;
const mismatchedInstallers = [nsisInstaller, msiInstaller].filter(
  (installer) => !basename(installer).startsWith(expectedInstallerPrefix),
);
if (mismatchedInstallers.length > 0) {
  console.error(
    `Installer filename version does not match release version ${version}`,
    mismatchedInstallers.map((installer) => basename(installer)),
  );
  process.exit(1);
}

const base = `https://github.com/PanDuroDev/Kurogane/releases/download/v${version}`;
const entry = (artifact) => ({
  signature: readFileSync(siblingSignature(artifact), "utf8").trim(),
  url: `${base}/${basename(artifact)}`,
});
const signed = (suffix) => {
  const artifact = findFile(suffix);
  return artifact && siblingSignature(artifact) ? artifact : null;
};

// macOS ships one universal app (Apple silicon and Intel); Linux an AppImage,
// and .deb/.rpm when the bundler signed them. Their keys are added only when
// the release carries them.
const otherPlatforms = {};
const macApp = signed(".app.tar.gz");
if (macApp) {
  for (const key of ["darwin-aarch64", "darwin-x86_64", "darwin-aarch64-app", "darwin-x86_64-app"]) {
    otherPlatforms[key] = entry(macApp);
  }
}
const appImage = signed(".appimage");
if (appImage) {
  otherPlatforms["linux-x86_64"] = entry(appImage);
  otherPlatforms["linux-x86_64-appimage"] = entry(appImage);
}
const deb = signed(".deb");
if (deb) otherPlatforms["linux-x86_64-deb"] = entry(deb);
const rpm = signed(".rpm");
if (rpm) otherPlatforms["linux-x86_64-rpm"] = entry(rpm);

writeFileSync(
  join(dir, "latest.json"),
  JSON.stringify(
    {
      version,
      notes,
      pub_date: new Date().toISOString(),
      platforms: {
        // Prefer installer-specific targets. Keep the generic target as a compatibility fallback.
        "windows-x86_64-nsis": {
          signature: readFileSync(nsisSignature, "utf8").trim(),
          url: `${base}/${basename(nsisInstaller)}`,
        },
        "windows-x86_64": {
          signature: readFileSync(nsisSignature, "utf8").trim(),
          url: `${base}/${basename(nsisInstaller)}`,
        },
        "windows-x86_64-msi": {
          signature: readFileSync(msiSignature, "utf8").trim(),
          url: `${base}/${basename(msiInstaller)}`,
        },
        ...otherPlatforms,
      },
    },
    null,
    2,
  ),
);
console.log(`latest.json -> ${version} (NSIS: ${basename(nsisInstaller)}, MSI: ${basename(msiInstaller)}; also ${Object.keys(otherPlatforms).join(", ") || "no other platforms"})`);
