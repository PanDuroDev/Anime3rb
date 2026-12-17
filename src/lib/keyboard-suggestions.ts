/*
 * What the phone keyboard offers above its letters, as on the iPhone: ways to
 * finish a word, the word that may come next, and the right spelling of a
 * slip. The words come from the lists in keyboard-data, well-known titles, the
 * titles in the person's lists, and what was typed since the app was opened.
 * What is typed is never saved or sent.
 */
import { ACCOUNT_CHANGE_EVENT } from "./accounts";
import { capitals, keyboardRows, type KeyboardLanguage } from "./keyboard-layouts";
import { readPersonalLibrary } from "./personal-library";

/* ---------- Words ---------- */

const FILES: Record<KeyboardLanguage, () => Promise<{ WORDS: string; KEPT: string; NEXT: string }>> = {
  en: () => import("./keyboard-data/en"), ar: () => import("./keyboard-data/ar"), fa: () => import("./keyboard-data/fa"),
  ur: () => import("./keyboard-data/ur"), tr: () => import("./keyboard-data/tr"), fr: () => import("./keyboard-data/fr"),
  es: () => import("./keyboard-data/es"), de: () => import("./keyboard-data/de"), it: () => import("./keyboard-data/it"),
  pt: () => import("./keyboard-data/pt"), id: () => import("./keyboard-data/id"), ru: () => import("./keyboard-data/ru"),
};

type Entry = { word: string; key: string; rank: number };
type Dictionary = {
  entries: readonly Entry[];
  /** Small letters -> how common the word is, 0 first. */
  ranks: ReadonlyMap<string, number>;
  /** The words with one key, the commonest first. */
  alike: ReadonlyMap<string, readonly Entry[]>;
  /** Names and rude words: never offered, and never changed. */
  untouched: ReadonlySet<string>;
  next: ReadonlyMap<string, readonly string[]>;
};
const dictionaries = new Map<KeyboardLanguage, Dictionary>();

/** Names that come up in this app, written as people search for them. */
const TITLES = [
  "naruto shippuden", "one piece", "attack on titan", "demon slayer", "jujutsu kaisen", "hunter x hunter", "death note",
  "dragon ball super", "fullmetal alchemist brotherhood", "my hero academia", "tokyo ghoul", "tokyo revengers", "chainsaw man",
  "spy x family", "black clover", "blue lock", "solo leveling", "sousou no frieren", "vinland saga", "sword art online",
  "steins gate", "code geass", "fairy tail", "one punch man", "mob psycho", "cowboy bebop", "detective conan", "haikyuu",
  "bleach", "gintama", "evangelion", "monster", "berserk", "dandadan", "kaiju", "oshi no ko", "re zero", "overlord", "konosuba",
  "parasyte", "violet evergarden", "your lie in april", "your name", "spirited away", "howl's moving castle", "pokemon",
  "digimon", "doraemon", "captain tsubasa", "inazuma eleven", "slam dunk", "kuroko no basket", "apothecary diaries",
  "game of thrones", "breaking bad", "better call saul", "the walking dead", "stranger things", "the dark knight",
  "interstellar", "inception", "batman", "superman", "spider man", "avengers endgame", "star wars", "harry potter",
  "lord of the rings", "the matrix", "fight club", "joker", "gladiator", "titanic", "avatar", "peaky blinders", "prison break",
  "ناروتو شيبودن", "ون بيس", "هجوم العمالقة", "قاتل الشياطين", "جوجوتسو كايسن", "القناص", "مذكرة الموت", "دراغون بول",
  "أكاديمية بطلي", "طوكيو غول", "طوكيو ريفنجرز", "بلاك كلوفر", "بلو لوك", "سولو ليفلينج", "فينلاند ساغا", "المحقق كونان",
  "هايكيو", "بليتش", "كابتن ماجد", "سلام دانك", "بوكيمون", "ديجيمون", "عهد الأصدقاء", "باب الحارة", "قيامة أرطغرل",
  "المؤسس عثمان", "وادي الذئاب", "صراع العروش", "فارس الظلام", "باتمان", "سبايدرمان", "سوبرمان", "هاري بوتر", "سيد الخواتم",
  "مسلسل", "مسلسلات", "فيلم", "أفلام", "أنمي", "الحلقة", "الموسم", "مترجم", "مدبلج",
] as const;

const ARABIC = /[؀-ۿ]/;
const CYRILLIC = /[Ѐ-ӿ]/;
const WORD = /[\p{L}\p{M}'’‌]+/gu;

/** The same for every way people write a letter: "أ" and "ا", "é" and "e", "don't" and "dont". */
export function wordKey(word: string): string {
  return word.toLowerCase()
    .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/[ىی]/g, "ي").replace(/ک/g, "ك")
    .replace(/['’‌]/g, "").replace(/ı/g, "i")
    .normalize("NFD").replace(/\p{M}/gu, "");
}

const small = (word: string) => word.toLowerCase().replace(/’/g, "'");

/** The word that ends where the text does; empty after a space. */
export function wordBefore(text: string): string {
  return /[\p{L}\p{M}'’‌]+$/u.exec(text)?.[0] ?? "";
}

/** The word before the last space: "^" where a sentence starts, and none after a comma. */
export function earlierWord(text: string): string {
  const trimmed = text.trimEnd();
  if (!trimmed || /[.!?؟۔]$/.test(trimmed)) return "^";
  return small(wordBefore(trimmed));
}

export async function loadWords(language: KeyboardLanguage): Promise<void> {
  if (dictionaries.has(language)) return;
  const { WORDS, KEPT, NEXT } = await FILES[language]();
  const entries = WORDS.split(" ").map((word, rank) => ({ word, key: wordKey(word), rank }));
  const alike = new Map<string, Entry[]>();
  for (const entry of entries) {
    const same = alike.get(entry.key);
    if (same) same.push(entry);
    else alike.set(entry.key, [entry]);
  }
  dictionaries.set(language, {
    entries,
    ranks: new Map(entries.map(({ word, rank }) => [small(word), rank])),
    alike,
    untouched: new Set(KEPT.split(" ")),
    next: new Map(NEXT.split("|").map((line) => {
      const [word, ...after] = line.split(" ");
      return [word, after];
    })),
  });
}

/* ---------- What was typed since the app was opened ---------- */

const LEARNED_LIMIT = 300;
let learned: readonly string[] = [];
const learnedNext = new Map<string, string>();
/** Words whose correction was taken back. */
const kept = new Set<string>();

export function learnWord(word: string, before = ""): void {
  if (before && before !== "^") learnedNext.set(before, word);
  if (Array.from(word).length < 3) return;
  const key = wordKey(word);
  learned = [word, ...learned.filter((entry) => wordKey(entry) !== key)].slice(0, LEARNED_LIMIT);
}

/** The person wants this word as it is. */
export function keepWord(word: string): void {
  kept.add(small(word));
}

export function forgetWords(): void {
  learned = [];
  learnedNext.clear();
  kept.clear();
}

/** One profile's words are not offered to the next. Returns a function that stops. */
export function startSuggestions(): () => void {
  window.addEventListener(ACCOUNT_CHANGE_EVENT, forgetWords);
  return () => window.removeEventListener(ACCOUNT_CHANGE_EVENT, forgetWords);
}

/** Whether a word is written in the letters of a language's keys. */
function belongs(word: string, language: KeyboardLanguage): boolean {
  if (language === "ar" || language === "fa" || language === "ur") return ARABIC.test(word);
  if (language === "ru") return CYRILLIC.test(word);
  return !ARABIC.test(word) && !CYRILLIC.test(word);
}

/** Titles as lists of words, the person's own first. */
function titles(language: KeyboardLanguage): string[][] {
  let own: string[] = [];
  try {
    own = readPersonalLibrary().map((record) => record.name);
  } catch {
    // Without the lists there are still the well-known ones.
  }
  return [...own, ...TITLES]
    .map((title): string[] => title.match(WORD) ?? [])
    .filter((words) => words.length > 0 && belongs(words.join(""), language));
}

/* ---------- Finishing a word ---------- */

function firstCapital(language: KeyboardLanguage, word: string): string {
  const [first = "", ...rest] = Array.from(word);
  return capitals(language, first) + rest.join("");
}

/** A word in the capitals the person started it with. */
function inStyle(language: KeyboardLanguage, word: string, typed: string): string {
  const [start = "", ...more] = Array.from(typed);
  if (more.length && typed !== typed.toLowerCase() && typed === typed.toUpperCase()) return capitals(language, word);
  return start === start.toLowerCase() ? word : firstCapital(language, word);
}

/** Up to two words that finish what was typed. A search looks among titles first. */
export function completions(typed: string, language: KeyboardLanguage, search: boolean): string[] {
  const start = wordKey(typed);
  if (!start) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  const take = (word: string, key = wordKey(word)) => {
    if (found.length === 2 || !key.startsWith(start) || seen.has(key)) return;
    const styled = inStyle(language, word, typed);
    // A whole word is worth offering only with its right letters, as "أحمد" for "احمد".
    if (small(styled) === small(typed)) return;
    seen.add(key);
    found.push(styled);
  };
  for (const word of learned) if (belongs(word, language)) take(word);
  const names = titles(language).flat().filter((word) => word.length > 2);
  if (search) for (const word of names) take(word);
  for (const { word, key } of dictionaries.get(language)?.entries ?? []) {
    if (found.length === 2) break;
    take(word, key);
  }
  if (!search) for (const word of names) take(word);
  return found;
}

/* ---------- The next word ---------- */

/** Up to three words that may come after a text that ends in a space or is empty. */
export function nextWords(text: string, language: KeyboardLanguage, search: boolean): string[] {
  const before = earlierWord(text);
  const starts = before === "^";
  // A search has no sentences to start.
  if (!before || (starts && search)) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  const take = (word: string) => {
    const key = wordKey(word);
    if (found.length === 3 || seen.has(key) || !belongs(word, language)) return;
    seen.add(key);
    found.push(starts ? firstCapital(language, word) : word);
  };
  const last = learnedNext.get(before);
  if (last) take(last);
  if (!starts) {
    const key = wordKey(before);
    for (const words of titles(language)) {
      words.forEach((word, index) => { if (index && wordKey(words[index - 1]) === key) take(word); });
    }
  }
  for (const word of dictionaries.get(language)?.next.get(before) ?? []) take(word);
  return found;
}

/* ---------- Correcting ---------- */

/** Languages whose list is long enough to say that a word does not exist. */
const FULLY_CORRECTED: ReadonlySet<KeyboardLanguage> = new Set(["en", "fr", "es", "it", "pt", "id"]);
/** English words that are also a contraction without its apostrophe. */
const OWN_WORDS = new Set("ill id wed shell hell well were its shed whore lets".split(" "));
const ENGLISH_I = /^i(?:'(?:m|ll|d|ve))?$/;
/** A slip is corrected only to a word this common. */
const COMMON = 2500;

/** The letters around each key, so a slip of the finger can be told from another word. */
const neighbours = new Map<KeyboardLanguage, Map<string, string>>();
function near(language: KeyboardLanguage, left: string, right: string): boolean {
  let around = neighbours.get(language);
  if (!around) {
    const spots = keyboardRows(language, "letters", "text").flatMap((row, y) => {
      let x = row.side;
      return row.keys.flatMap((key) => {
        const middle = x + key.width / 2;
        x += key.width;
        return key.kind === "char" ? [{ text: key.text, x: middle, y }] : [];
      });
    });
    around = new Map(spots.map((spot) => [spot.text, spots
      .filter((other) => other !== spot && Math.abs(other.y - spot.y) <= 1 && Math.abs(other.x - spot.x) < 1.2)
      .map((other) => other.text).join("")]));
    neighbours.set(language, around);
  }
  return around.get(left)?.includes(right) ?? false;
}

/** How a finger slips: two letters swapped, the key beside the right one, a letter left out or one too many. */
function slipCost(typed: string, word: string, language: KeyboardLanguage): number {
  if (typed[0] !== word[0] || Math.abs(typed.length - word.length) > 1) return Infinity;
  let at = 0;
  while (at < typed.length && typed[at] === word[at]) at += 1;
  if (typed.length === word.length) {
    if (typed[at] === word[at + 1] && typed[at + 1] === word[at] && typed.slice(at + 2) === word.slice(at + 2)) return 1;
    return typed.slice(at + 1) === word.slice(at + 1) && near(language, typed[at], word[at]) ? 2 : Infinity;
  }
  const [long, short] = typed.length > word.length ? [typed, word] : [word, typed];
  if (long.slice(at + 1) !== short.slice(at)) return Infinity;
  // A doubled letter, as in "hapy" and "reallly", is the likeliest of these.
  return long[at] === long[at - 1] ? 1 : 3;
}

/** The word that was meant, when that is clear enough to write it without asking. */
export function correction(typed: string, language: KeyboardLanguage, search: boolean): string | null {
  const dictionary = dictionaries.get(language);
  const word = small(typed);
  const [first = "", ...rest] = Array.from(typed);
  // Capitals inside a word are meant.
  if (!dictionary || !first || rest.some((letter) => letter !== letter.toLowerCase()) || kept.has(word)) return null;
  if (language === "en" && ENGLISH_I.test(word)) return first === "I" ? null : firstCapital("en", word);
  if ([...learned, ...titles(language).flat()].some((entry) => small(entry) === word)) return null;
  const rank = dictionary.ranks.get(word) ?? Infinity;
  const key = wordKey(typed);
  const arabic = ARABIC.test(word);
  // Someone who typed an accent, an apostrophe or a hamza meant it.
  if (dictionary.untouched.has(word) || (arabic ? /[أإآ]/.test(word) : word !== key)) return null;

  // The same letters, written another way: "الى", "cok", "dont".
  const plain = (text: string) => text.replace(/[أإآ]/g, "ا");
  const [best, second] = (dictionary.alike.get(key) ?? []).filter((entry) => small(entry.word) !== word
    // "علي" and "على" are both right, so in Arabic only the hamza is put in.
    && (!arabic || plain(entry.word) === plain(word)));
  // People leave out the hamza all the time, while "mochten" and "möchten" are two words.
  const rarer = arabic ? best?.rank * 4 + 20 : best?.rank * 40 + 2000;
  if (best && best.rank < COMMON * 2 && rank > rarer) {
    const clear = !second || second.rank > best.rank * 4 + 60;
    return clear && !(language === "en" && OWN_WORDS.has(word)) ? inStyle(language, best.word, typed) : null;
  }
  if (rank !== Infinity || !FULLY_CORRECTED.has(language) || key.length < (search ? 5 : 3)) return null;

  let chosen: Entry | null = null;
  let lowest = Infinity;
  for (const entry of dictionary.entries) {
    if (entry.rank >= COMMON) break;
    if (entry.key.length < 3) continue;
    const slip = slipCost(key, entry.key, language);
    // Of three letters only a swap is clear, as in "teh".
    if (Math.min(key.length, entry.key.length) < 4 && (slip !== 1 || key.length !== entry.key.length || entry.rank > 300)) continue;
    // A rarer word has to be a likelier slip.
    const cost = slip + entry.rank / COMMON;
    if (cost < lowest) { lowest = cost; chosen = entry; }
  }
  return chosen && inStyle(language, chosen.word, typed);
}
