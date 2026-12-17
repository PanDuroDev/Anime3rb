/**
 * Writes src/lib/keyboard-data/ for the phone keyboard's suggestions and its
 * emoji search, one pair of files per language:
 *
 *   node scripts/build-keyboard-words.mjs <folder> [language …]
 *
 * The folder holds, for each language (such as "en"):
 *   en.freq.txt       https://github.com/hermitdave/FrequencyWords (2018, 50k), CC BY-SA 4.0
 *   en.sentences.txt  https://tatoeba.org/downloads, one sentence a line, CC BY 2.0 FR
 *   en.bad.txt        https://github.com/LDNOOBW (words never to suggest), CC BY 4.0
 *   en.emoji.json, en.derived.json   annotations of https://github.com/unicode-org/cldr-json
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { EMOJI } from "../src/lib/emoji.ts";

const FOLDER = process.argv[2];
const OUT = new URL("../src/lib/keyboard-data/", import.meta.url);

/** Words kept. Languages whose slips are corrected need to know more of them. */
const LIMITS = { en: 20000, fr: 20000, es: 20000, it: 20000, pt: 20000, id: 20000, ur: 3000 };
const LIMIT = 8000;
/** Languages whose sentences are too few to vouch for every word. */
const FEW_SENTENCES = new Set(["ar", "fa", "id", "ur"]);
/** Words that a next word is kept for. */
const STARTS = 2500;
/** People that fill Tatoeba's sentences. */
const NAMES = /^(tom|tom's|mary|mary's|maria|marie|sami|layla|ziri|boston|muiriel|yanni|skura|том|тома|тому|томом|томе|мэри|бостон|توم|ماري|سامي|ليلى|تام|زيري|ياني|سكورا|مری|ٹام|میری|tom'un|tom'a|tom'u|mary'nin)$/;
const ALSO_BAD = { id: "kontol memek ngentot bangsat jancok pepek bajingan lonte perek", ur: "" };
/** One-letter words; the other single letters are scraps. */
const SINGLE = { en: "i a", fr: "à a y", es: "a e o u y", it: "a e è i o", pt: "a à e é o", ru: "а в и к о с у я", ar: "و", fa: "و", tr: "o", ur: "", de: "", id: "" };

const read = (name) => (existsSync(`${FOLDER}/${name}`) ? readFileSync(`${FOLDER}/${name}`, "utf8") : "");
const ARABIC = new Set(["ar", "fa", "ur"]);
const script = (language) => (ARABIC.has(language) ? /^[\u0621-\u064A\u066E-\u06D3\u200c']+$/ : language === "ru" ? /^[а-яё'-]+$/ : /^[a-z\u00df-\u024f']+$/);

/** One spelling for what people type in several ways. */
function clean(text, language) {
  const plain = text.replace(/[’`]/g, "'");
  if (!ARABIC.has(language)) return plain;
  const bare = plain.replace(/[\u0640\u064B-\u0652\u0670]/g, "");
  return language === "ar" ? bare : bare.replace(/ي/g, "ی").replace(/ك/g, "ک");
}

for (const language of process.argv.length > 3 ? process.argv.slice(3) : Object.keys(SINGLE)) {
  const tag = language === "tr" ? "tr" : "en";
  const lower = (word) => word.toLocaleLowerCase(tag);
  const bad = new Set([
    ...read(`${language}.bad.txt`).split(/\r?\n/),
    ...(ARABIC.has(language) || language === "ru" ? [] : read("en.bad.txt").split(/\r?\n/)),
    ...(ALSO_BAD[language] ?? "").split(" "),
  ].map((word) => clean(lower(word.trim()), language)).filter(Boolean));
  const single = new Set(SINGLE[language].split(" "));
  const right = script(language);
  const good = (word) => right.test(word) && !/^'|'$|''/.test(word) && !bad.has(word) && !NAMES.test(word)
    && (word.length > 1 || single.has(word));

  const spelled = (word) => right.test(word) && word.length > 2 && !/^'|'$/.test(word);
  const unsaid = new Map();

  // Sentences give the capitals, the apostrophes and what follows what.
  const counts = new Map();
  const forms = new Map();
  const pairs = new Map();
  let total = 0;
  const add = (map, key, by = 1) => map.set(key, (map.get(key) ?? 0) + by);
  for (const line of read(`${language}.sentences.txt`).split("\n")) {
    let before = "^";
    // A comma or a full stop starts again.
    for (const part of clean(line, language).split(/([^\p{L}\p{M}'\u200c\s-]+)/u)) {
      if (/[^\p{L}\p{M}'\u200c\s-]/u.test(part)) { before = /[.!?؟۔]/.test(part) ? "^" : ""; continue; }
      for (const raw of part.match(/[\p{L}\p{M}'\u200c]+/gu) ?? []) {
        const word = raw.replace(/^'+|'+$/g, "");
        const key = lower(word);
        if (!good(key)) { if (spelled(key)) unsaid.set(key, (unsaid.get(key) ?? 0) + 1); before = ""; continue; }
        total += 1;
        add(counts, key);
        if (before !== "^") { if (!forms.has(key)) forms.set(key, new Map()); add(forms.get(key), word); }
        if (before) { if (!pairs.has(before)) pairs.set(before, new Map()); add(pairs.get(before), key); }
        before = key;
      }
    }
  }

  const scores = new Map();
  for (const [word, count] of counts) if (count > (FEW_SENTENCES.has(language) ? 0 : 1)) scores.set(word, count / total);
  const subtitles = read(`${language}.freq.txt`).split(/\r?\n/).map((line) => line.split(" "))
    .map(([word, count]) => [clean(word ?? "", language), Number(count)]).filter(([word, count]) => count && good(word));
  const all = subtitles.reduce((sum, [, count]) => sum + count, 0);
  for (const [word, count] of subtitles) {
    if (scores.has(word) || FEW_SENTENCES.has(language)) add(scores, word, count / all);
  }

  const shape = (word) => {
    const seen = [...(forms.get(word) ?? [])].sort((left, right) => right[1] - left[1])[0];
    const form = seen?.[0] ?? word;
    // Headlines in capitals are not a spelling.
    return form.length > 1 && form === form.toUpperCase() && form !== form.toLowerCase() && form.length > 4 ? word : form;
  };
  const ranked = [...scores].sort((left, right) => right[1] - left[1]).slice(0, LIMITS[language] ?? LIMIT).map(([word]) => word);
  const known = new Set(ranked);
  const enough = counts.size > 60000 ? 8 : FEW_SENTENCES.has(language) ? 2 : 4;
  const next = ["^", ...ranked.slice(0, STARTS)].flatMap((word) => {
    const after = [...(pairs.get(word) ?? [])].filter(([other, count]) => count >= enough && known.has(other) && other !== word)
      .sort((left, right) => right[1] - left[1]).slice(0, 3).map(([other]) => shape(other));
    return after.length ? [`${word} ${after.join(" ")}`] : [];
  });

  // Emoji: its name and keywords, in the order of emoji.ts.
  const bare = (emoji) => emoji.replace(/\uFE0F/g, "");
  const names = new Map();
  for (const file of ["derived", "emoji"]) {
    const { annotations, annotationsDerived } = JSON.parse(read(`${language}.${file}.json`));
    for (const [emoji, { default: words = [], tts = [] }] of Object.entries((annotations ?? annotationsDerived).annotations)) {
      names.set(bare(emoji), [...tts, ...words]);
    }
  }
  const emoji = Object.values(EMOJI).flatMap((list) => list.split(" ")).map((entry) => {
    const words = (names.get(bare(entry)) ?? []).flatMap((name) => clean(lower(name), language).split(/[^\p{L}\p{M}\p{N}'\u200c]+/u));
    return [...new Set(words.filter((word) => word.length > 1))].slice(0, 9).join(" ");
  });

  mkdirSync(OUT, { recursive: true });
  const note = "// Written by scripts/build-keyboard-words.mjs. Do not edit.";
  writeFileSync(new URL(`${language}.ts`, OUT), [
    `${note} Words from FrequencyWords (CC BY-SA 4.0) and Tatoeba (CC BY 2.0 FR);`,
    "// this file is under CC BY-SA 4.0.",
    `export const WORDS = ${JSON.stringify(ranked.map(shape).join(" "))};`,
    "/** Left as they are typed, and never offered. */",
    `export const KEPT = ${JSON.stringify([...unsaid].filter(([, count]) => count > 4).sort((a, b) => b[1] - a[1]).slice(0, 80).map(([word]) => word).join(" "))};`,
    "/** A word, and the likeliest ones after it. \"^\" is the start of a sentence. */",
    `export const NEXT = ${JSON.stringify(next.join("|"))};`,
    "",
  ].join("\n"));
  writeFileSync(new URL(`emoji-${language}.ts`, OUT), [
    `${note} Names from Unicode CLDR (Unicode License v3).`,
    `export const EMOJI_NAMES = ${JSON.stringify(emoji.join("|"))};`,
    "",
  ].join("\n"));
  console.log(language, ranked.length, "words,", next.length, "with a next one,", emoji.filter(Boolean).length, "of", emoji.length, "emoji named;", next[0]);
  console.log("   ", ranked.slice(0, 14).map(shape).join(" "), "| …", ranked.slice(-6).map(shape).join(" "));
}
