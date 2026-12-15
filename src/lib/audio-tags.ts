/*
 * Reads a song file's own tags (title, artist, album and cover) so music the
 * user adds shows like any other song. Covers the common formats: ID3v2 in
 * MP3 files, Vorbis comments in FLAC, and iTunes-style atoms in M4A/MP4.
 * Anything it can't read is simply left out.
 */

export type AudioTags = {
  title?: string;
  artist?: string;
  album?: string;
  picture?: { mime: string; data: Uint8Array<ArrayBuffer> };
};

const latin1 = new TextDecoder("latin1");
const utf8 = new TextDecoder("utf-8");

const clean = (value: string | undefined) => {
  const text = value?.replace(/\0+$/g, "").replace(/\0/g, " / ").trim();
  return text ? text : undefined;
};

function sniffMime(data: Uint8Array, fallback = "image/jpeg") {
  if (data[0] === 0x89 && data[1] === 0x50) return "image/png";
  if (data[0] === 0xff && data[1] === 0xd8) return "image/jpeg";
  if (data[0] === 0x47 && data[1] === 0x49) return "image/gif";
  if (data[0] === 0x52 && data[8] === 0x57) return "image/webp";
  return fallback;
}

/* ── ID3v2 (MP3) ───────────────────────────────────────────────────────── */

const synchsafe = (b: Uint8Array, at: number) =>
  ((b[at] & 0x7f) << 21) | ((b[at + 1] & 0x7f) << 14) | ((b[at + 2] & 0x7f) << 7) | (b[at + 3] & 0x7f);

function decodeText(encoding: number, bytes: Uint8Array): string {
  if (encoding === 1 || encoding === 2) {
    let little = encoding === 1;
    let start = 0;
    if (bytes[0] === 0xff && bytes[1] === 0xfe) { little = true; start = 2; }
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) { little = false; start = 2; }
    return new TextDecoder(little ? "utf-16le" : "utf-16be").decode(bytes.subarray(start));
  }
  return (encoding === 3 ? utf8 : latin1).decode(bytes);
}

/** Where a text in `encoding` ends (its terminator), from `at`. */
function textEnd(bytes: Uint8Array, at: number, encoding: number): number {
  const wide = encoding === 1 || encoding === 2;
  for (let i = at; i < bytes.length; i += wide ? 2 : 1) {
    if (bytes[i] === 0 && (!wide || bytes[i + 1] === 0)) return i;
  }
  return bytes.length;
}

function readId3(bytes: Uint8Array): AudioTags | null {
  if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return null;
  const version = bytes[3];
  const flags = bytes[5];
  const end = Math.min(bytes.length, 10 + synchsafe(bytes, 6));
  let at = 10;
  if (flags & 0x40 && version >= 3) {
    at += version === 4 ? synchsafe(bytes, at) : ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) + 4;
  }
  const tags: AudioTags = {};
  let albumArtist: string | undefined;
  const small = version === 2;
  const headerSize = small ? 6 : 10;
  while (at + headerSize <= end) {
    const id = latin1.decode(bytes.subarray(at, at + (small ? 3 : 4)));
    if (!/^[A-Z0-9]{3,4}$/.test(id)) break;
    const size = small
      ? (bytes[at + 3] << 16) | (bytes[at + 4] << 8) | bytes[at + 5]
      : version === 4 ? synchsafe(bytes, at + 4) : ((bytes[at + 4] << 24) | (bytes[at + 5] << 16) | (bytes[at + 6] << 8) | bytes[at + 7]) >>> 0;
    const body = bytes.subarray(at + headerSize, Math.min(end, at + headerSize + size));
    at += headerSize + size;
    if (!body.length) continue;
    const encoding = body[0];
    const text = () => clean(decodeText(encoding, body.subarray(1)));
    if (id === "TIT2" || id === "TT2") tags.title ??= text();
    else if (id === "TPE1" || id === "TP1") tags.artist ??= text();
    else if (id === "TPE2" || id === "TP2") albumArtist ??= text();
    else if (id === "TALB" || id === "TAL") tags.album ??= text();
    else if ((id === "APIC" || id === "PIC") && !tags.picture) {
      let p = 1;
      let mime: string;
      if (small) {
        const format = latin1.decode(body.subarray(1, 4)).toLowerCase();
        mime = format === "png" ? "image/png" : "image/jpeg";
        p = 4;
      } else {
        const mimeEnd = body.indexOf(0, 1);
        mime = latin1.decode(body.subarray(1, mimeEnd)).toLowerCase() || "image/jpeg";
        p = mimeEnd + 1;
      }
      p += 1; // Picture type.
      const descriptionEnd = textEnd(body, p, encoding);
      p = descriptionEnd + (encoding === 1 || encoding === 2 ? 2 : 1);
      const data = body.slice(p);
      if (data.length > 16) tags.picture = { mime: mime.includes("/") ? mime : sniffMime(data), data };
    }
  }
  tags.artist ??= albumArtist;
  return tags;
}

/* ── FLAC ──────────────────────────────────────────────────────────────── */

function readFlac(bytes: Uint8Array): AudioTags | null {
  if (bytes.length < 8 || latin1.decode(bytes.subarray(0, 4)) !== "fLaC") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tags: AudioTags = {};
  let at = 4;
  for (let last = false; !last && at + 4 <= bytes.length;) {
    last = (bytes[at] & 0x80) !== 0;
    const type = bytes[at] & 0x7f;
    const size = (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3];
    const start = at + 4;
    at = start + size;
    if (at > bytes.length) break;
    if (type === 4) {
      let p = start + 4 + view.getUint32(start, true);
      const count = view.getUint32(p, true);
      p += 4;
      for (let i = 0; i < count && p + 4 <= at; i += 1) {
        const length = view.getUint32(p, true);
        const comment = utf8.decode(bytes.subarray(p + 4, p + 4 + length));
        p += 4 + length;
        const split = comment.indexOf("=");
        const key = comment.slice(0, split).toUpperCase();
        const value = clean(comment.slice(split + 1));
        if (key === "TITLE") tags.title ??= value;
        else if (key === "ARTIST" || key === "ALBUMARTIST") tags.artist ??= value;
        else if (key === "ALBUM") tags.album ??= value;
      }
    } else if (type === 6 && !tags.picture) {
      let p = start + 4;
      const mimeLength = view.getUint32(p);
      const mime = latin1.decode(bytes.subarray(p + 4, p + 4 + mimeLength));
      p += 4 + mimeLength;
      p += 4 + view.getUint32(p); // Description.
      p += 16; // Width, height, depth and colours.
      const length = view.getUint32(p);
      const data = bytes.slice(p + 4, p + 4 + length);
      if (data.length > 16) tags.picture = { mime: mime || sniffMime(data), data };
    }
  }
  return tags;
}

/* ── MP4 / M4A ─────────────────────────────────────────────────────────── */

function readMp4(bytes: Uint8Array): AudioTags | null {
  if (bytes.length < 12 || latin1.decode(bytes.subarray(4, 8)) !== "ftyp") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tags: AudioTags = {};
  const walk = (from: number, to: number, path: string) => {
    let at = from;
    while (at + 8 <= to) {
      let size = view.getUint32(at);
      const type = latin1.decode(bytes.subarray(at + 4, at + 8));
      let header = 8;
      if (size === 1 && at + 16 <= to) {
        size = Number(view.getBigUint64(at + 8));
        header = 16;
      } else if (size === 0) size = to - at;
      if (size < header || at + size > to) return;
      const inner = path ? `${path}.${type}` : type;
      if (type === "moov" || type === "udta" || type === "ilst") {
        walk(at + header, at + size, inner);
      } else if (type === "meta") {
        walk(at + header + 4, at + size, inner);
      } else if (path.endsWith("ilst")) {
        // Each item holds a "data" atom: 4-byte type flags, 4 reserved, the value.
        const dataAt = at + header;
        if (dataAt + 16 <= at + size && latin1.decode(bytes.subarray(dataAt + 4, dataAt + 8)) === "data") {
          const kind = view.getUint32(dataAt + 8) & 0xffffff;
          const value = bytes.subarray(dataAt + 16, dataAt + view.getUint32(dataAt));
          if (type === "©nam") tags.title ??= clean(utf8.decode(value));
          else if (type === "©ART" || type === "aART") tags.artist ??= clean(utf8.decode(value));
          else if (type === "©alb") tags.album ??= clean(utf8.decode(value));
          else if (type === "covr" && !tags.picture && value.length > 16) {
            tags.picture = { mime: kind === 14 ? "image/png" : kind === 13 ? "image/jpeg" : sniffMime(value), data: value.slice() };
          }
        }
      }
      at += size;
    }
  };
  walk(0, bytes.length, "");
  return tags;
}

export function readAudioTags(buffer: ArrayBuffer): AudioTags {
  const bytes = new Uint8Array(buffer);
  try {
    return readId3(bytes) ?? readFlac(bytes) ?? readMp4(bytes) ?? {};
  } catch {
    return {};
  }
}
