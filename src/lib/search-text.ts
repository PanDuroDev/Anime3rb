// Arabic diacritics (harakat), superscript alef, Quranic marks and the
// tatweel stretch: no site's search matches on them.
const ARABIC_MARKS = /[\u064B-\u065F\u0670\u0640\u06D6-\u06ED]/g;
// Zero-width spaces and joiners, direction marks and embeddings, the Arabic
// letter mark and the BOM: pasted or phone-typed text often carries them.
const INVISIBLE_FORMAT = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\u061C\uFEFF]/g;
// Arabic-Indic and Persian digits, the default on phone Arabic keyboards.
const EASTERN_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g;

/**
 * Search text as sites expect it: no Arabic diacritics, tatweel or invisible
 * marks, Western digits, single spaces. Mirrors the backend's `clean`.
 */
export function cleanSearchText(value: string): string {
  return value
    .replace(ARABIC_MARKS, "")
    .replace(INVISIBLE_FORMAT, "")
    .replace(EASTERN_DIGITS, (digit) => String((digit.charCodeAt(0) - 0x0660) % 0x90))
    .replace(/\s+/g, " ")
    .trim();
}
