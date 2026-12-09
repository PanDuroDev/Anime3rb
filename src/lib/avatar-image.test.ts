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
    for (const type of ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "image/bmp"]) {
      expect(() => validateAvatarFile(file(type))).not.toThrow();
    }
    expect(() => validateAvatarFile(file("image/svg+xml"))).toThrow(/SVG/);
    expect(() => validateAvatarFile(file("application/octet-stream"))).toThrow(/JPEG, PNG/);
    expect(() => validateAvatarFile(file("image/png", 0))).toThrow(/empty/);
    expect(() => validateAvatarFile(file("image/png", AVATAR_MAX_UPLOAD_BYTES + 1))).toThrow(/20 MB/);
  });

  it("accepts every supported picker background format, including GIF", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/bmp"]) {
      expect(() => validateBackgroundFile(file(type))).not.toThrow();
    }
    expect(() => validateBackgroundFile(file("image/svg+xml"))).toThrow(/SVG/);
    expect(() => validateBackgroundFile(file("image/gif", AVATAR_MAX_UPLOAD_BYTES + 1))).toThrow(/20 MB/);
  });
});
