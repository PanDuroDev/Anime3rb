/*
 * The keys of the phone keyboard, in the order and proportions of Apple's
 * iPhone keyboards. Widths are shares of the row, which is ten keys wide in
 * English and eleven in Arabic.
 */

export type KeyboardLanguage = "en" | "ar";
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
  /** Empty space at each end of the row, and between its outer keys and the rest. */
  side: number;
  gap: number;
};

const LETTERS: Record<KeyboardLanguage, readonly [string, string, string]> = {
  en: ["qwertyuiop", "asdfghjkl", "zxcvbnm"],
  ar: ["ضصثقفغعهخحج", "شسيبلاتنمكة", "ءظطذدزروى"],
};
const NUMBERS: Record<KeyboardLanguage, readonly [string, string, string]> = {
  en: ["1234567890", "-/:;()$&@\"", ".,?!'"],
  ar: ["١٢٣٤٥٦٧٨٩٠", "-/:؛()﷼&@\"", ".،؟!'"],
};
const SYMBOLS: Record<KeyboardLanguage, readonly [string, string, string]> = {
  en: ["[]{}#%^*+=", "_\\|~<>€£¥•", ".,?!'"],
  ar: ["[]{}#%^*+=", "_\\|~<>€£¥•", ".،؟!'"],
};

/** What a long press on a key offers, as on the iPhone. */
const MORE: Record<string, string> = {
  a: "àáâäæãåā", c: "çćč", e: "èéêëēėę", i: "îïíīįì", l: "ł", n: "ñń", o: "ôöòóœøōõ",
  s: "ßśš", u: "ûüùúū", y: "ÿ", z: "žźż",
  "ا": "أإآٱ", "و": "ؤ", "ي": "ئى", "ى": "ئي", "ه": "ةۀ", "ة": "ه", "ء": "أإؤئ",
  "ب": "پ", "ج": "چ", "ز": "ژ", "ف": "ڤ", "ك": "گک", "د": "ڈ", "ر": "ڑ",
  "0": "°", "-": "–—•", "/": "\\", "$": "€£¥₩₽", "﷼": "$€£¥", "&": "§", "\"": "“”„«»", "'": "‘’`",
  ".": "…", "?": "¿؟", "؟": "?", "!": "¡", "%": "‰", "=": "≠≈", ",": "،", "،": ",", "؛": ";", ";": "؛",
};
"١٢٣٤٥٦٧٨٩٠".split("").forEach((digit, index) => { MORE[digit] = "1234567890"[index]; });
/** "لا" is two letters, so it cannot be in the strings above. */
const MORE_WORDS: Record<string, readonly string[]> = { "ل": ["لا", "لأ", "لإ", "لآ"] };

function char(text: string, width = 1): CharKey {
  return { kind: "char", id: text, text, width, more: MORE_WORDS[text] ?? Array.from(MORE[text] ?? "") };
}

const chars = (text: string, width = 1) => Array.from(text, (letter) => char(letter, width));

const PLANE_LABELS = {
  en: { letters: "ABC", numbers: "123", symbols: "#+=" },
  ar: { letters: "أ‌ب‌ج", numbers: "١٢٣", symbols: "#+=" },
} as const;

export const LETTERS_LABEL: Record<KeyboardLanguage, string> = {
  en: PLANE_LABELS.en.letters,
  ar: PLANE_LABELS.ar.letters,
};

function plane(language: KeyboardLanguage, to: "letters" | "numbers" | "symbols", width: number): ActionKey {
  return { kind: "plane", id: `to-${to}`, to, width, label: PLANE_LABELS[language][to] };
}

function bottomRow(language: KeyboardLanguage, current: KeyboardPlane, field: FieldKind): KeyboardRow {
  const extra = field === "email" ? ["@", "."] : field === "url" ? ["/", "."] : [];
  return {
    side: 0,
    gap: 0,
    keys: [
      plane(language, current === "letters" ? "numbers" : "letters", 1.25),
      { kind: "emoji", id: "emoji", width: 1.25 },
      { kind: "space", id: "space", width: 5 - extra.length },
      ...extra.map((text) => char(text)),
      { kind: "return", id: "return", width: 2.5 },
    ],
  };
}

/** The four rows of a plane. */
export function keyboardRows(language: KeyboardLanguage, current: KeyboardPlane, field: FieldKind): readonly KeyboardRow[] {
  if (current === "pad") {
    return [
      ...["123", "456", "789"].map((digits) => ({ side: 0, gap: 0, keys: chars(digits) })),
      {
        side: 0,
        gap: 0,
        keys: [{ kind: "return", id: "return", width: 1 }, char("0"), { kind: "delete", id: "delete", width: 1 }],
      },
    ];
  }
  const remove = (width: number): ActionKey => ({ kind: "delete", id: "delete", width });
  if (current === "letters") {
    const [first, second, third] = LETTERS[language];
    return [
      { side: 0, gap: 0, keys: chars(first) },
      { side: language === "en" ? 0.5 : 0, gap: 0, keys: chars(second) },
      language === "en"
        ? { side: 0, gap: 0.2, keys: [{ kind: "shift", id: "shift", width: 1.3 }, ...chars(third), remove(1.3)] }
        : { side: 0, gap: 0.3, keys: [...chars(third), remove(1.7)] },
      bottomRow(language, current, field),
    ];
  }
  const [first, second, third] = (current === "numbers" ? NUMBERS : SYMBOLS)[language];
  return [
    { side: 0, gap: 0, keys: chars(first) },
    { side: 0, gap: 0, keys: chars(second) },
    {
      side: 0,
      gap: 0.2,
      keys: [plane(language, current === "numbers" ? "symbols" : "numbers", 1.3), ...chars(third, 1.4), remove(1.3)],
    },
    bottomRow(language, current, field),
  ];
}
