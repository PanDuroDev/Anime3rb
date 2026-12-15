import { describe, expect, it } from "vitest";
import { readAudioTags } from "./audio-tags";

const enc = new TextEncoder();
const cover = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(40).fill(7)]);

function id3(frames: [string, Uint8Array][]): ArrayBuffer {
  const parts = frames.map(([id, body]) => {
    const frame = new Uint8Array(10 + body.length);
    frame.set(enc.encode(id));
    new DataView(frame.buffer).setUint32(4, body.length);
    frame.set(body, 10);
    return frame;
  });
  const length = parts.reduce((total, part) => total + part.length, 0);
  const out = new Uint8Array(10 + length + 64);
  out.set(enc.encode("ID3"));
  out[3] = 3;
  out[6] = (length >> 21) & 127; out[7] = (length >> 14) & 127; out[8] = (length >> 7) & 127; out[9] = length & 127;
  let at = 10;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out.buffer;
}
const text = (value: string) => new Uint8Array([3, ...enc.encode(value)]);
const utf16 = (value: string) => {
  const bytes = [1, 0xff, 0xfe];
  for (const char of value) { const code = char.charCodeAt(0); bytes.push(code & 255, code >> 8); }
  return new Uint8Array(bytes);
};

describe("readAudioTags", () => {
  it("reads an MP3's title, artist, album and cover", () => {
    const picture = new Uint8Array([0, ...enc.encode("image/jpeg"), 0, 3, 0, ...cover]);
    const tags = readAudioTags(id3([["TIT2", text("紅蓮華")], ["TPE1", utf16("LiSA")], ["TALB", text("LEO-NiNE")], ["APIC", picture]]));
    expect(tags).toMatchObject({ title: "紅蓮華", artist: "LiSA", album: "LEO-NiNE" });
    expect(tags.picture?.mime).toBe("image/jpeg");
    expect([...tags.picture!.data]).toEqual([...cover]);
  });

  it("falls back to the album artist", () => {
    expect(readAudioTags(id3([["TPE2", text("Aimer")], ["TIT2", text("Kataomoi")]])).artist).toBe("Aimer");
  });

  it("reads FLAC's Vorbis comments", () => {
    const comments = ["TITLE=Gurenge", "ARTIST=LiSA"].map((entry) => enc.encode(entry));
    const vendor = enc.encode("x");
    const body = new Uint8Array(4 + vendor.length + 4 + comments.reduce((total, c) => total + 4 + c.length, 0));
    const view = new DataView(body.buffer);
    view.setUint32(0, vendor.length, true);
    body.set(vendor, 4);
    let at = 4 + vendor.length;
    view.setUint32(at, comments.length, true);
    at += 4;
    for (const comment of comments) { view.setUint32(at, comment.length, true); body.set(comment, at + 4); at += 4 + comment.length; }
    const file = new Uint8Array(8 + body.length);
    file.set(enc.encode("fLaC"));
    file[4] = 0x84; file[5] = body.length >> 16; file[6] = (body.length >> 8) & 255; file[7] = body.length & 255;
    file.set(body, 8);
    expect(readAudioTags(file.buffer)).toMatchObject({ title: "Gurenge", artist: "LiSA" });
  });

  it("returns nothing for files without tags or broken ones", () => {
    expect(readAudioTags(new Uint8Array(32).buffer)).toEqual({});
    const broken = new Uint8Array(id3([["TIT2", text("Song")]])).slice(0, 14);
    expect(() => readAudioTags(broken.buffer)).not.toThrow();
  });
});
