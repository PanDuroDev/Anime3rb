// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  RESOURCES,
  applyDocumentLocale,
  currentLocale,
  formatNumber,
  localeDirection,
  plural,
  resetLocaleCache,
  translate,
  t,
  type TranslationKey,
} from "./i18n";
import { DEVICE_PREFERENCES_STORAGE_KEY, SUPPORTED_LOCALES } from "./preferences";

beforeEach(() => {
  localStorage.clear();
  resetLocaleCache();
  applyDocumentLocale("en");
});

describe("English-only interface", () => {
  it("ships English as the only interface language", () => {
    expect(SUPPORTED_LOCALES).toEqual(["en"]);
    expect(Object.keys(RESOURCES)).toEqual(["en"]);
  });

  it("contains no Arabic text in any interface string", () => {
    for (const value of Object.values(RESOURCES.en)) {
      expect(value).not.toMatch(/[\u0600-\u06FF]/);
    }
  });

  it("falls back to English when an older Arabic locale is stored", () => {
    localStorage.setItem(DEVICE_PREFERENCES_STORAGE_KEY, JSON.stringify({ theme: "dark", locale: "ar" }));
    resetLocaleCache();

    expect(currentLocale()).toBe("en");
    expect(t("nav.home")).toBe("Home");
  });

  it("keeps the document left-to-right", () => {
    applyDocumentLocale("en");

    expect(localeDirection("en")).toBe("ltr");
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
  });
});

describe("translation lookup", () => {
  it("returns the English text", () => {
    expect(translate("en", "nav.home")).toBe("Home");
  });

  it("never renders an unknown key as a crash", () => {
    expect(translate("en", "missing.key" as TranslationKey)).toBe("missing.key");
  });

  it("interpolates named placeholders and leaves unknown ones alone", () => {
    expect(translate("en", "state.errorDetail", { message: "Timeout" })).toBe("Timeout");
    expect(translate("en", "state.errorDetail", { other: "x" })).toBe("{message}");
  });
});

describe("formatting", () => {
  it("uses English plural categories", () => {
    const forms = { one: "{count} item", other: "{count} items" };
    expect(plural("en", 1, forms)).toBe("1 item");
    expect(plural("en", 2, forms)).toBe("2 items");
  });

  it("groups English numbers", () => {
    expect(formatNumber("en", 1234)).toBe("1,234");
  });
});
