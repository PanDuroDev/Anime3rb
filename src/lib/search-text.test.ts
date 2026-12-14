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
});
