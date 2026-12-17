/* The phone keyboard's own labels, in the language it is typing, and what it remembers. */

export const KEYBOARD_WORDS = {
  en: {
    name: "English", space: "space", copy: "Copy", cut: "Cut", paste: "Paste", all: "Select All", clear: "Clear",
    empty: "What you copy appears here until you close the app.", secret: "Private text",
    recent: "Frequently Used", smileys: "Smileys & People", nature: "Animals & Nature", food: "Food & Drink",
    activity: "Activity", travel: "Travel & Places", objects: "Objects", symbols: "Symbols", flags: "Flags",
  },
  ar: {
    name: "العربية", space: "مسافة", copy: "نسخ", cut: "قص", paste: "لصق", all: "تحديد الكل", clear: "مسح",
    empty: "ما تنسخه يظهر هنا حتى تغلق التطبيق.", secret: "نص خاص",
    recent: "المستخدمة كثيرًا", smileys: "الوجوه والأشخاص", nature: "الحيوانات والطبيعة", food: "الطعام والشراب",
    activity: "الأنشطة", travel: "السفر والأماكن", objects: "الأشياء", symbols: "الرموز", flags: "الأعلام",
  },
} as const;

export type KeyboardWords = (typeof KEYBOARD_WORDS)["en" | "ar"];

export function readStored(key: string): string {
  try { return localStorage.getItem(key) ?? ""; } catch { return ""; }
}

export function writeStored(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* Full or blocked: only the preference is lost. */ }
}
