/**
 * Writes src/lib/emoji.ts from Unicode's own list, for the phone keyboard:
 *
 *   node scripts/build-emoji.mjs emoji-test.txt
 *
 * The list is https://unicode.org/Public/emoji/15.1/emoji-test.txt. Emoji newer
 * than NEWEST are left out, because older phones draw them as empty boxes.
 */
import { readFileSync, writeFileSync } from "node:fs";

const NEWEST = 13.1;
/** Unicode's groups -> the keyboard's. */
const GROUPS = {
  "Smileys & Emotion": "smileys",
  "People & Body": "smileys",
  "Animals & Nature": "nature",
  "Food & Drink": "food",
  "Activities": "activity",
  "Travel & Places": "travel",
  "Objects": "objects",
  "Symbols": "symbols",
  "Flags": "flags",
};

const groups = new Map(Object.values(GROUPS).map((id) => [id, []]));
let group = null;
for (const line of readFileSync(process.argv[2], "utf8").split(/\r?\n/)) {
  const heading = /^# group: (.+)$/.exec(line);
  if (heading) { group = groups.get(GROUPS[heading[1]]) ?? null; continue; }
  const entry = /^([0-9A-F ]+?)\s*; fully-qualified\s*# \S+ E([\d.]+) /.exec(line);
  // Skin tones would fill the list six times over.
  if (!entry || !group || Number(entry[2]) > NEWEST || /1F3F[B-F]/.test(entry[1])) continue;
  group.push(String.fromCodePoint(...entry[1].split(" ").map((code) => parseInt(code, 16))));
}

writeFileSync(new URL("../src/lib/emoji.ts", import.meta.url), [
  "// Written by scripts/build-emoji.mjs from Unicode's emoji-test.txt. Do not edit.",
  "",
  "export const EMOJI = {",
  ...[...groups].map(([id, list]) => `  ${id}: "${list.join(" ")}",`),
  "} as const;",
  "",
].join("\n"));
console.log([...groups].map(([id, list]) => `${id} ${list.length}`).join(", "));
