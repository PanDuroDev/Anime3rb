/** Every icon in the app comes from MingCute, drawn by <Icon>. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

execFileSync(process.execPath, [fileURLToPath(new URL("build-icons.mjs", import.meta.url)), "--check"], { stdio: "inherit" });

const components = readdirSync(new URL("src", root), { recursive: true })
  .map((file) => "src/" + String(file).replaceAll("\\", "/"))
  .filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"))
  .map((file) => ({ file, source: read(file).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "") }));

assert.deepEqual(
  components.filter(({ source }) => source.includes("<svg")).map(({ file }) => file).sort(),
  // ProfileAvatar draws profile pictures, which are illustrations.
  ["src/components/Icon.tsx", "src/components/ProfileAvatar.tsx"],
  "icons are drawn only by <Icon>",
);

const symbols = /[\u2190-\u21FF\u2300-\u23FF\u2600-\u27BF\u2B00-\u2BFF\u{1F000}-\u{1FAFF}]|>\s*[!+\u00D7\u2212\u2014]\s*</u;
for (const { file, source } of components) {
  assert.equal(symbols.exec(source)?.[0], undefined, `${file} uses a text symbol as an icon`);
}

console.log("Icons: all from MingCute.");
