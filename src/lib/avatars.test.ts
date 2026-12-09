import { describe, expect, it } from "vitest";
import {
  BUNDLED_AVATARS,
  bundledAvatarFor,
  isBundledAvatarId,
} from "./avatars";

const STABLE_IDS = [
  "fox",
  "cat",
  "owl",
  "panda",
  "robot",
  "astronaut",
  "frog",
  "ghost",
  "sun",
  "moon",
  "leaf",
  "wave",
];

describe("bundled avatars", () => {
  it("keeps the stored avatar ids stable", () => {
    expect(BUNDLED_AVATARS.map((avatar) => avatar.id)).toEqual(STABLE_IDS);
    expect(new Set(BUNDLED_AVATARS.map((avatar) => avatar.label)).size).toBe(12);
  });

  it("ships self-contained portrait artwork without remote resources", () => {
    for (const avatar of BUNDLED_AVATARS) {
      expect(avatar.background).toMatch(/^#[0-9a-f]{6}$/i);
      expect(avatar.body).toContain("<path");
      expect(avatar.body).toContain("<ellipse");
      expect(avatar.body).not.toMatch(/\{[a-z]+\}/i);
      expect(avatar.body).not.toMatch(/https?:|url\(|<image|<script/i);
    }
  });

  it("resolves only bundled ids", () => {
    expect(isBundledAvatarId("fox")).toBe(true);
    expect(isBundledAvatarId("not-a-glyph")).toBe(false);
    expect(isBundledAvatarId(7)).toBe(false);
    expect(bundledAvatarFor("fox")?.label).toBe("Aiko");
    expect(bundledAvatarFor("not-a-glyph")).toBeNull();
  });
});
