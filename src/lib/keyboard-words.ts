/* The phone keyboard's own labels, and what it remembers. */
import { isKeyboardLanguage, type KeyboardLanguage } from "./keyboard-layouts";

const EN = {
  copy: "Copy", cut: "Cut", paste: "Paste", all: "Select All", clear: "Clear",
  empty: "What you copy appears here until you close the app. What you pin stays.", secret: "Private text",
  recent: "Frequently Used", smileys: "Smileys & People", nature: "Animals & Nature", food: "Food & Drink",
  activity: "Activity", travel: "Travel & Places", objects: "Objects", symbols: "Symbols", flags: "Flags",
  correct: "Auto-Correction", search: "Search Emoji", none: "No Emoji Found",
  phone: "Phone’s keyboard", phoneNote: "For every other language",
  listening: "Listening…", denied: "Allow the microphone in Android’s settings",
  unavailable: "This phone has no speech service", language: "Voice typing lacks this language",
  network: "Voice typing needs the internet", nothing: "Nothing was heard", failed: "Voice typing stopped",
};

const AR: typeof EN = {
  copy: "نسخ", cut: "قص", paste: "لصق", all: "تحديد الكل", clear: "مسح",
  empty: "ما تنسخه يظهر هنا حتى تغلق التطبيق، وما تثبّته يبقى.", secret: "نص خاص",
  recent: "المستخدمة كثيرًا", smileys: "الوجوه والأشخاص", nature: "الحيوانات والطبيعة", food: "الطعام والشراب",
  activity: "الأنشطة", travel: "السفر والأماكن", objects: "الأشياء", symbols: "الرموز", flags: "الأعلام",
  correct: "التصحيح التلقائي", search: "البحث عن إيموجي", none: "لا يوجد إيموجي",
  phone: "لوحة مفاتيح الهاتف", phoneNote: "لكل اللغات الأخرى",
  listening: "أستمع…", denied: "اسمح بالميكروفون من إعدادات أندرويد",
  unavailable: "لا توجد خدمة صوت في هذا الهاتف", language: "الكتابة بالصوت لا تدعم هذه اللغة",
  network: "الكتابة بالصوت تحتاج إلى الإنترنت", nothing: "لم أسمع شيئًا", failed: "توقفت الكتابة بالصوت",
};

export type KeyboardWords = typeof EN;

/** Arabic while typing Arabic, and the app's English otherwise. */
export const keyboardWords = (language: KeyboardLanguage): KeyboardWords => (language === "ar" ? AR : EN);

export function readStored(key: string): string {
  try { return localStorage.getItem(key) ?? ""; } catch { return ""; }
}

export function writeStored(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* Full or blocked: only the preference is lost. */ }
}

const LANGUAGES_KEY = "kurogane-keyboard-languages";

/** The language in use, and the one the globe goes back to. */
export type LanguagePair = readonly [KeyboardLanguage, KeyboardLanguage];

export function readLanguages(): LanguagePair {
  const [current = "", before = ""] = readStored(LANGUAGES_KEY).split(" ");
  if (!isKeyboardLanguage(current)) return ["en", "ar"];
  if (isKeyboardLanguage(before) && before !== current) return [current, before];
  return [current, current === "en" ? "ar" : "en"];
}

export const writeLanguages = (pair: LanguagePair): void => writeStored(LANGUAGES_KEY, pair.join(" "));
