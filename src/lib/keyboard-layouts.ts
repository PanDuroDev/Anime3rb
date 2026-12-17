/*
 * The keys of the phone keyboard, in the order and proportions of Apple's
 * iPhone keyboards. Widths are shares of the row: one key of the first row of
 * letters is 1. Languages without a layout here are typed on the phone's own
 * keyboard, which the language list can open.
 */

export type KeyboardLanguage = "en" | "ar" | "fa" | "ur" | "tr" | "fr" | "es" | "de" | "it" | "pt" | "id" | "ru";
export type KeyboardPlane = "letters" | "numbers" | "symbols" | "pad";
/** What the field takes, which decides the keys beside the space bar. */
export type FieldKind = "text" | "email" | "url" | "password" | "number";
export type ReturnAction = "search" | "go" | "next" | "done" | "return";

export type CharKey = { kind: "char"; id: string; text: string; width: number; more: readonly string[] };
export type ActionKey = {
  kind: "shift" | "delete" | "plane" | "emoji" | "space" | "return";
  id: string;
  width: number;
  /** Where a plane key goes. */
  to?: KeyboardPlane;
  label?: string;
};
export type KeyboardKey = CharKey | ActionKey;
export type KeyboardRow = {
  keys: readonly KeyboardKey[];
  /** Empty space at each end of the row. */
  side: number;
  /** Empty space beside the outer keys of the third row, in percent of the row. */
  gap: number;
};

type Layout = {
  /** The language's own name. */
  name: string;
  /** For capitals and for typing by voice. */
  tag: string;
  space: string;
  letters: readonly [string, string, string];
  /** Written right to left, with no capitals. */
  arabic?: boolean;
  digits?: string;
  currency?: string;
  /** The label of the key that goes back to the letters. */
  abc?: string;
};

const EASTERN = "١٢٣٤٥٦٧٨٩٠";
const PERSIAN = "۱۲۳۴۵۶۷۸۹۰";
const QWERTY = ["qwertyuiop", "asdfghjkl", "zxcvbnm"] as const;

const LAYOUTS: Record<KeyboardLanguage, Layout> = {
  en: { name: "English", tag: "en-US", space: "space", letters: QWERTY },
  ar: {
    name: "العربية", tag: "ar-SA", space: "مسافة", letters: ["ضصثقفغعهخحج", "شسيبلاتنمكة", "ءظطذدزروى"],
    arabic: true, digits: EASTERN, currency: "﷼", abc: "أ‌ب‌ج",
  },
  fa: {
    name: "فارسی", tag: "fa-IR", space: "فاصله", letters: ["ضصثقفغعهخحج", "شسیبلاتنمکگ", "ظطزرذدپوچ"],
    arabic: true, digits: PERSIAN, currency: "﷼", abc: "ا‌ب‌پ",
  },
  ur: {
    name: "اردو", tag: "ur-PK", space: "وقفہ", letters: ["طصھدٹپتبجح", "مورنلہاکیے", "قفعسشغزخچگں"],
    arabic: true, abc: "ا‌ب‌پ",
  },
  tr: { name: "Türkçe", tag: "tr-TR", space: "boşluk", letters: ["qwertyuıopğü", "asdfghjklşi", "zxcvbnmöç"], currency: "₺" },
  fr: { name: "Français", tag: "fr-FR", space: "espace", letters: ["azertyuiop", "qsdfghjklm", "wxcvbn'"], currency: "€" },
  es: { name: "Español", tag: "es-ES", space: "espacio", letters: ["qwertyuiop", "asdfghjklñ", "zxcvbnm"], currency: "€" },
  de: { name: "Deutsch", tag: "de-DE", space: "Leerzeichen", letters: ["qwertzuiopü", "asdfghjklöä", "yxcvbnm"], currency: "€" },
  it: { name: "Italiano", tag: "it-IT", space: "spazio", letters: QWERTY, currency: "€" },
  pt: { name: "Português", tag: "pt-BR", space: "espaço", letters: QWERTY },
  id: { name: "Indonesia", tag: "id-ID", space: "spasi", letters: QWERTY },
  ru: { name: "Русский", tag: "ru-RU", space: "пробел", letters: ["йцукенгшщзх", "фывапролджэ", "ячсмитьбю"], currency: "₽", abc: "АБВ" },
};

export const KEYBOARD_LANGUAGES = Object.keys(LAYOUTS) as KeyboardLanguage[];
export const isKeyboardLanguage = (value: string): value is KeyboardLanguage =>
  (KEYBOARD_LANGUAGES as string[]).includes(value);
export const languageInfo = (language: KeyboardLanguage): Readonly<Layout> => LAYOUTS[language];
export const lettersLabel = (language: KeyboardLanguage) => LAYOUTS[language].abc ?? "ABC";

/** The text in capitals, where the language has them. */
export function capitals(language: KeyboardLanguage, text: string): string {
  const upper = text.toLocaleUpperCase(LAYOUTS[language].tag);
  // "ß" would become two letters.
  return Array.from(upper).length === Array.from(text).length ? upper : text;
}

const SYMBOLS = ["[]{}#%^*+=", "_\\|~<>€£¥•"] as const;

/** What a long press on a key offers, as on the iPhone. */
const MORE: Record<string, string> = {
  a: "àáâäæãåā", c: "çćč", e: "èéêëēėę", g: "ğ", i: "îïíīįì", l: "ł", n: "ñń", o: "ôöòóœøōõ",
  s: "ßśšş", u: "ûüùúū", y: "ÿ", z: "žźż", "ı": "îï", "е": "ё", "ь": "ъ",
  "ا": "أإآٱ", "و": "ؤ", "ي": "ئى", "ى": "ئي", "ه": "ةۀ", "ة": "ه", "ء": "أإؤئ",
  "ب": "پ", "ج": "چ", "ز": "ژ", "ف": "ڤ", "ك": "گک", "ی": "ئي", "ک": "ك",
  "د": "ڈ", "ر": "ڑ", "ہ": "ۂۃ", "ے": "ۓ", "ت": "ثة", "س": "ص", "ع": "ء", "ح": "ه", "ط": "ظ",
  "0": "°", "-": "–—•", "/": "\\", "$": "€£¥₩₽", "€": "$£¥", "₺": "$€£", "₽": "$€£", "﷼": "$€£¥",
  "&": "§", "\"": "“”„«»", "'": "‘’`", ".": "…", "۔": ".…", "?": "¿؟", "؟": "?", "!": "¡", "%": "‰", "=": "≠≈",
  ",": "،", "،": ",", "؛": ";", ";": "؛",
};
/** Letters that mean something else under another language's key. */
const MORE_IN: Partial<Record<KeyboardLanguage, Record<string, string>>> = {
  ar: { "ت": "", "س": "", "ع": "", "ح": "", "ط": "" },
  fa: { "ت": "ة", "س": "", "ع": "", "ح": "", "ط": "", "ه": "ة" },
  // The letters Urdu's rows have no key for.
  ur: { "ا": "آأ", "ز": "ذژضظ", "و": "ؤ", "ب": "", "ج": "", "ف": "", "ک": "", "ی": "ئء", "ر": "ڑ", "د": "ڈ", "ت": "ثۃ" },
};
for (const digits of [EASTERN, PERSIAN]) {
  Array.from(digits).forEach((digit, index) => { MORE[digit] = "1234567890"[index]; });
}

function char(language: KeyboardLanguage, text: string, width = 1): CharKey {
  // "لا" is two letters on one key.
  const more = text === "ل" ? ["لا", "لأ", "لإ", "لآ"] : Array.from(MORE_IN[language]?.[text] ?? MORE[text] ?? "");
  return { kind: "char", id: text, text, width, more };
}

const chars = (language: KeyboardLanguage, text: string, width = 1) =>
  Array.from(text, (letter) => char(language, letter, width));

const remove = (width: number): ActionKey => ({ kind: "delete", id: "delete", width });

function plane(language: KeyboardLanguage, to: "letters" | "numbers" | "symbols", width: number): ActionKey {
  const { digits } = LAYOUTS[language];
  const label = to === "letters" ? lettersLabel(language) : to === "symbols" ? "#+=" : digits?.slice(0, 3) ?? "123";
  return { kind: "plane", id: `to-${to}`, to, width, label };
}

/** Space between the outer keys of the third row and its letters. */
const GAP = 0.2;

function letterRows(language: KeyboardLanguage): readonly KeyboardRow[] {
  const { letters: [first, second, third], arabic } = LAYOUTS[language];
  const units = Math.max(first.length, third.length + (arabic ? 1 : 0));
  // Shift and delete share what the letters leave; without capitals, delete has it alone.
  const left = units - third.length;
  const outer = arabic ? Math.min(left - (left > 1 ? GAP : 0), 1.8) : left / 2 - GAP;
  const gap = (arabic ? left - outer : GAP) / units * 100;
  return [
    { side: (units - first.length) / 2, gap: 0, keys: chars(language, first) },
    { side: (units - second.length) / 2, gap: 0, keys: chars(language, second) },
    {
      side: 0,
      gap,
      keys: [
        ...(arabic ? [] : [{ kind: "shift", id: "shift", width: outer } as const]),
        ...chars(language, third),
        remove(outer),
      ],
    },
  ];
}

function signRows(language: KeyboardLanguage, current: "numbers" | "symbols"): readonly KeyboardRow[] {
  const { arabic, digits = "1234567890", currency = "$" } = LAYOUTS[language];
  const [first, second] = current === "symbols"
    ? SYMBOLS
    : [digits, `-/:${arabic ? "؛" : ";"}()${currency}&@"`];
  const third = arabic ? `${language === "ur" ? "۔" : "."}،؟!'` : ".,?!'";
  return [
    { side: 0, gap: 0, keys: chars(language, first) },
    { side: 0, gap: 0, keys: chars(language, second) },
    {
      side: 0,
      gap: GAP * 10,
      keys: [plane(language, current === "numbers" ? "symbols" : "numbers", 1.3), ...chars(language, third, 1.4), remove(1.3)],
    },
  ];
}

/** The four rows of a plane. */
export function keyboardRows(language: KeyboardLanguage, current: KeyboardPlane, field: FieldKind): readonly KeyboardRow[] {
  if (current === "pad") {
    return [
      ...["123", "456", "789"].map((digits) => ({ side: 0, gap: 0, keys: chars("en", digits) })),
      { side: 0, gap: 0, keys: [{ kind: "return", id: "return", width: 1 }, char("en", "0"), remove(1)] },
    ];
  }
  const beside = field === "email" ? ["@", "."] : field === "url" ? ["/", "."] : [];
  return [
    ...(current === "letters" ? letterRows(language) : signRows(language, current)),
    {
      side: 0,
      gap: 0,
      keys: [
        plane(language, current === "letters" ? "numbers" : "letters", 1.25),
        { kind: "emoji", id: "emoji", width: 1.25 },
        { kind: "space", id: "space", width: 5 - beside.length },
        ...beside.map((text) => char("en", text)),
        { kind: "return", id: "return", width: 2.5 },
      ],
    },
  ];
}
