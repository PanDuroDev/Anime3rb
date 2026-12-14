import { describe, expect, it } from "vitest";
import { cleanSearchText } from "./search-text";

describe("cleanSearchText", () => {
  it("drops Arabic diacritics and tatweel but keeps the letters", () => {
    expect(cleanSearchText("  نَارُوتُو   شيبودن ")).toBe("ناروتو شيبودن");
    expect(cleanSearchText("الهيـــبة")).toBe("الهيبة");
  });

  it("only tidies spaces in Latin text", () => {
    expect(cleanSearchText(" One   Piece ")).toBe("One Piece");
  });

  it("drops invisible direction marks and uses Western digits", () => {
    expect(cleanSearchText("\u200Fون\u200C بيس\u061C")).toBe("ون بيس");
    expect(cleanSearchText("\uFEFFnaruto\u200B")).toBe("naruto");
    expect(cleanSearchText("باب الحارة ١٠")).toBe("باب الحارة 10");
    expect(cleanSearchText("ون بيس ۲")).toBe("ون بيس 2");
    expect(cleanSearchText("هجوم\u00A0العمالقة\u2009 ")).toBe("هجوم العمالقة");
  });
});
