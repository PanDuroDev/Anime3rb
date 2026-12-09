import { describe, expect, it } from "vitest";
import {
  AVATAR_MAX_UPLOAD_BYTES,
  isAnimatedWebp,
  validateAvatarFile,
  validateBackgroundFile,
} from "./avatar-image";

function riffWebp(chunkId: string): Uint8Array {
  const bytes = new Uint8Array(12 + 8 + 4);
  bytes.set(new TextEncoder().encode("RIFF"), 0);
  bytes.set(new TextEncoder().encode("WEBP"), 8);
  bytes.set(new TextEncoder().encode(chunkId), 12);
  bytes[16] = 4;
  return bytes;
}

const file = (type: string, size = 1024) => ({ type, size }) as File;

describe("avatar image validation", () => {
  it("detects animated WebP chunks without decoding pixels", () => {
    expect(isAnimatedWebp(riffWebp("ANIM"))).toBe(true);
    expect(isAnimatedWebp(riffWebp("VP8 "))).toBe(false);
    expect(isAnimatedWebp(new Uint8Array(4))).toBe(false);
  });

  it("accepts supported avatars and rejects SVG or oversized files", () => {
    expect(() => validateAvatarFile(file("image/png"))).not.toThrow();
    expect(() => validateAvatarFile(file("image/gif"))).not.toThrow();
    expect(() => validateAvatarFile(file("image/svg+xml"))).toThrow(/SVG/);
    expect(() => validateAvatarFile(file("image/avif"))).toThrow(/JPEG, PNG/);
    expect(() => validateAvatarFile(file("image/png", 0))).toThrow(/empty/);
    expect(() => validateAvatarFile(file("image/png", AVATAR_MAX_UPLOAD_BYTES + 1))).toThrow(/1.5 MB/);
  });

  it("rejects animated or unsupported picker backgrounds", () => {
    expect(() => validateBackgroundFile(file("image/webp"))).not.toThrow();
    expect(() => validateBackgroundFile(file("image/gif"))).toThrow(/static/);
    expect(() => validateBackgroundFile(file("image/avif"))).toThrow(/static/);
  });
});
