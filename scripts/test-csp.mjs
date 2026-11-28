import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const config = JSON.parse(await readFile("src-tauri/tauri.conf.json", "utf8"));
const security = config.app?.security;
assert.ok(security, "Tauri security configuration must exist");

function sources(policy, directive) {
  const value = policy?.[directive];
  assert.equal(typeof value, "string", `${directive} must be a string`);
  return new Set(value.trim().split(/\\s+/));
}

function requireSources(policy, directive, expected) {
  const actual = sources(policy, directive);
  for (const source of expected) {
    assert.ok(actual.has(source), `${directive} is missing ${source}`);
  }
  return actual;
}

const production = security.csp;
assert.ok(production && typeof production === "object", "Production CSP must be enabled");
requireSources(production, "default-src", ["'self'"]);
requireSources(production, "base-uri", ["'self'"]);
requireSources(production, "object-src", ["'none'"]);
requireSources(production, "frame-src", ["'none'"]);
requireSources(production, "form-action", ["'self'"]);
requireSources(production, "script-src", ["'self'"]);
requireSources(production, "style-src", ["'self'"]);
requireSources(production, "style-src-attr", ["'unsafe-inline'"]);
requireSources(production, "font-src", ["'self'", "data:"]);
requireSources(production, "connect-src", ["'self'", "ipc:", "http://ipc.localhost"]);

const images = requireSources(production, "img-src", [
  "'self'",
  "data:",
  "https://media.kitsu.app",
  "https://media.kitsu.io",
  "https://artworks.thetvdb.com",
  "https://image.tmdb.org",
  "https://cdn.anidb.net",
  "https://cdn.nogitsu.com",
  "https://thumbnails.vid3rb.com"
]);
assert.ok(images.size <= 10, "Image sources should remain an explicit allowlist");

const media = requireSources(production, "media-src", ["'self'", "https://video.vid3rb.com"]);
assert.ok(media.size <= 2, "Media sources should remain limited to the app and its video host");

const productionConnections = sources(production, "connect-src");
assert.ok(!productionConnections.has("https:"), "Production connections must not allow every HTTPS origin");
assert.ok(!productionConnections.has("*"), "Production connections must not use a wildcard");
for (const directive of ["script-src", "style-src"]) {
  const allowed = sources(production, directive);
  assert.ok(!allowed.has("'unsafe-inline'"), `${directive} must not allow unsafe inline content`);
  assert.ok(!allowed.has("'unsafe-eval'"), `${directive} must not allow eval`);
}

const development = security.devCsp;
assert.ok(development && typeof development === "object", "Development CSP must be explicit");
requireSources(development, "connect-src", ["'self'", "ipc:", "http://ipc.localhost", "ws:"]);
requireSources(development, "style-src", ["'self'", "'unsafe-inline'"]);
requireSources(development, "img-src", [
  "https://media.kitsu.app",
  "https://media.kitsu.io",
  "https://artworks.thetvdb.com",
  "https://image.tmdb.org",
  "https://cdn.anidb.net",
  "https://cdn.nogitsu.com",
  "https://thumbnails.vid3rb.com"
]);
requireSources(development, "media-src", ["https://video.vid3rb.com"]);

console.log("CSP configuration checks passed.");
