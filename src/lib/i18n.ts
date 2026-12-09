import {
  readPreferences,
  setPreference,
  type Locale,
} from "./preferences";

/**
 * Flat, dot-namespaced resources keep keys greppable and let Arabic fall back
 * to English key by key while the translation pass is in progress.
 */
const en = {
  "nav.home": "Home",
  "nav.search": "Search",
  "nav.browse": "Browse",
  "nav.favorites": "Favorites",
  "nav.watchlist": "Watchlist",
  "nav.history": "History",
  "nav.settings": "Settings",
  "action.retry": "Retry",
  "action.cancel": "Cancel",
  "action.close": "Close",
  "action.back": "Back",
  "action.loadMore": "Load more",
  "state.loading": "Loading…",
  "state.empty": "Nothing here yet",
  "state.error": "Something went wrong.",
  "state.errorDetail": "{message}",
  "settings.title": "Settings",
  "settings.eyebrow": "Personalize your app",
  "profiles.title": "Who's watching?",
} as const;

export type TranslationKey = keyof typeof en;

const ar: Partial<Record<TranslationKey, string>> = {
  "nav.home": "الرئيسية",
  "nav.search": "البحث",
  "nav.browse": "تصفح",
  "nav.favorites": "المفضلة",
  "nav.watchlist": "قائمة المشاهدة",
  "nav.history": "السجل",
  "nav.settings": "الإعدادات",
  "action.retry": "إعادة المحاولة",
  "action.cancel": "إلغاء",
  "action.close": "إغلاق",
  "action.back": "رجوع",
  "action.loadMore": "المزيد",
  "state.loading": "جارٍ التحميل…",
  "state.empty": "لا يوجد شيء بعد",
  "state.error": "حدث خطأ ما.",
  "state.errorDetail": "{message}",
  "settings.title": "الإعدادات",
  "settings.eyebrow": "خصص تطبيقك",
  "profiles.title": "من يشاهد؟",
};

export const RESOURCES: Readonly<Record<Locale, Partial<Record<TranslationKey, string>>>> =
  Object.freeze({ en, ar });

export type TranslationParams = Record<string, string | number>;

export function localeDirection(locale: Locale): "ltr" | "rtl" {
  return locale === "ar" ? "rtl" : "ltr";
}

/** Interpolate `{name}` placeholders without touching any other braces. */
export function translate(
  locale: Locale,
  key: TranslationKey,
  params?: TranslationParams,
): string {
  const template: string | undefined =
    RESOURCES[locale][key] ?? RESOURCES.en[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match,
  );
}

let cachedLocale: Locale | null = null;

/** The locale in effect, read once from the persisted preference. */
export function currentLocale(): Locale {
  cachedLocale ??= readPreferences().locale;
  return cachedLocale;
}

export function applyDocumentLocale(locale: Locale): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = locale;
  document.documentElement.dir = localeDirection(locale);
}

/** Persist and activate a locale; screens re-render on the next mount. */
export function setLocale(locale: Locale): void {
  cachedLocale = locale;
  setPreference("locale", locale);
  applyDocumentLocale(locale);
}

/** Test hook: forget the cached locale after changing storage directly. */
export function resetLocaleCache(): void {
  cachedLocale = null;
}

/** Translate using the active locale. */
export function t(key: TranslationKey, params?: TranslationParams): string {
  return translate(currentLocale(), key, params);
}

export function formatNumber(locale: Locale, value: number): string {
  return new Intl.NumberFormat(locale).format(value);
}

export function formatDate(
  locale: Locale,
  timestamp: number,
  options: Intl.DateTimeFormatOptions = { dateStyle: "medium" },
): string {
  return new Intl.DateTimeFormat(locale, options).format(timestamp);
}

/**
 * Pick the plural form for `count` using the locale's own rules (Arabic has
 * six forms), falling back to `other` when a form is not translated.
 */
export function plural(
  locale: Locale,
  count: number,
  forms: Partial<Record<Intl.LDMLPluralRule, string>> & { other: string },
): string {
  const category = new Intl.PluralRules(locale).select(count);
  const template = forms[category] ?? forms.other;
  return template.replace(/\{count\}/g, formatNumber(locale, count));
}
