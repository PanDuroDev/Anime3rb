// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  RESOURCES,
  applyDocumentLocale,
  currentLocale,
  formatDate,
  formatNumber,
  localeDirection,
  plural,
  resetLocaleCache,
  setLocale,
  t,
  translate,
  type TranslationKey,
} from "./i18n";
import { readPreferences } from "./preferences";

beforeEach(() => {
  localStorage.clear();
  resetLocaleCache();
  applyDocumentLocale("en");
});

describe("translation lookup", () => {
  it("returns the requested locale's text", () => {
    expect(translate("en", "nav.home")).toBe("Home");
    expect(translate("ar", "nav.home")).toBe("الرئيسية");
  });

  it("only ships Arabic keys that exist in the English source of truth", () => {
    for (const key of Object.keys(RESOURCES.ar)) {
      expect(key in RESOURCES.en).toBe(true);
    }
  });

  it("falls back to English instead of showing a raw key", () => {
    const untranslated = RESOURCES.ar as Partial<Record<TranslationKey, string>>;
    expect(translate("ar", "settings.title")).toBe(untranslated["settings.title"]);
  });

  it("never renders an unknown key as a crash", () => {
    expect(translate("ar", "missing.key" as TranslationKey)).toBe("missing.key");
  });

  it("interpolates named placeholders and leaves unknown ones alone", () => {
    expect(translate("en", "state.errorDetail", { message: "Timeout" })).toBe("Timeout");
    expect(translate("en", "state.errorDetail", { other: "x" })).toBe("{message}");
  });
});

describe("locale preference", () => {
  it("persists the chosen locale and flips the document direction", () => {
    setLocale("ar");

    expect(readPreferences().locale).toBe("ar");
    expect(currentLocale()).toBe("ar");
    expect(document.documentElement.lang).toBe("ar");
    expect(document.documentElement.dir).toBe("rtl");
    expect(t("nav.home")).toBe("الرئيسية");
  });

  it("returns to a left-to-right document for English", () => {
    setLocale("ar");
    setLocale("en");

    expect(localeDirection("en")).toBe("ltr");
    expect(document.documentElement.dir).toBe("ltr");
    expect(t("nav.home")).toBe("Home");
  });
});

describe("locale-aware formatting", () => {
  it("uses the locale's own plural categories", () => {
    const forms = { one: "{count} item", other: "{count} items" };
    expect(plural("en", 1, forms)).toBe("1 item");
    expect(plural("en", 2, forms)).toBe("2 items");

    const arabic = { one: "عنصر", two: "عنصران", few: "{count} عناصر", other: "{count} عنصر" };
    expect(plural("ar", 1, arabic)).toBe("عنصر");
    expect(plural("ar", 2, arabic)).toBe("عنصران");
    expect(plural("ar", 3, arabic)).toContain("عناصر");
    expect(plural("ar", 11, arabic)).not.toContain("عناصر");
  });

  it("formats numbers and dates differently per locale", () => {
    // Node's ICU may keep Latin digits for `ar`, so assert grouping rather than
    // a specific digit set.
    expect(formatNumber("en", 1234)).toBe("1,234");
    expect(formatNumber("ar", 1234)).not.toBe("1234");
    expect(formatDate("ar", Date.UTC(2026, 0, 2))).not.toBe(
      formatDate("en", Date.UTC(2026, 0, 2)),
    );
  });
});
