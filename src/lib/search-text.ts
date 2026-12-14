// Arabic diacritics (harakat), superscript alef, Quranic marks and the
// tatweel stretch: no site's search matches on them.
const ARABIC_MARKS = /[\u064B-\u065F\u0670\u0640\u06D6-\u06ED]/g;

/** Search text as sites expect it: no Arabic diacritics or tatweel, single spaces. */
export function cleanSearchText(value: string): string {
  return value.replace(ARABIC_MARKS, "").replace(/\s+/g, " ").trim();
}
