import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// NSIS header/sidebar art in Anime3rb's monochrome square design.
const OUT = join("src-tauri", "nsis");
const BG = [0x09, 0x09, 0x09];
const LINE = [0x30, 0x30, 0x30];
const STRONG = [0x55, 0x55, 0x55];
const TEXT = [0xf5, 0xf5, 0xf5];

const FONT = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  3: ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
};

function canvas(width, height) {
  return { width, height, pixels: new Uint8Array(width * height * 3) };
}

function setPixel(image, x, y, color) {
  if (x < 0 || y < 0 || x >= image.width || y >= image.height) return;
  const offset = (y * image.width + x) * 3;
  image.pixels[offset] = color[0];
  image.pixels[offset + 1] = color[1];
  image.pixels[offset + 2] = color[2];
}

function fill(image, x, y, width, height, color) {
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) setPixel(image, x + column, y + row, color);
  }
}

function stroke(image, x, y, width, height, color) {
  fill(image, x, y, width, 1, color);
  fill(image, x, y + height - 1, width, 1, color);
  fill(image, x, y, 1, height, color);
  fill(image, x + width - 1, y, 1, height, color);
}

function text(image, value, x, y, scale, color) {
  [...value].forEach((character, index) => {
    const glyph = FONT[character];
    if (!glyph) return;
    glyph.forEach((row, rowIndex) => {
      [...row].forEach((cell, columnIndex) => {
        if (cell === "1") {
          fill(image, x + index * 6 * scale + columnIndex * scale, y + rowIndex * scale, scale, scale, color);
        }
      });
    });
  });
}

// Right-pointing play mark, the app's square glyph.
function play(image, x, y, width, height, color) {
  for (let column = 0; column < width; column += 1) {
    const barHeight = Math.round(height * (1 - column / width));
    if (barHeight > 0) fill(image, x + column, y + Math.round((height - barHeight) / 2), 1, barHeight, color);
  }
}

function bmp(image) {
  const rowSize = Math.ceil((image.width * 3) / 4) * 4;
  const pixelSize = rowSize * image.height;
  const buffer = Buffer.alloc(54 + pixelSize);
  buffer.write("BM", 0);
  buffer.writeUInt32LE(buffer.length, 2);
  buffer.writeUInt32LE(54, 10);
  buffer.writeUInt32LE(40, 14);
  buffer.writeInt32LE(image.width, 18);
  buffer.writeInt32LE(image.height, 22);
  buffer.writeUInt16LE(1, 26);
  buffer.writeUInt16LE(24, 28);
  buffer.writeUInt32LE(pixelSize, 34);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const source = (y * image.width + x) * 3;
      const target = 54 + (image.height - 1 - y) * rowSize + x * 3;
      buffer[target] = image.pixels[source + 2];
      buffer[target + 1] = image.pixels[source + 1];
      buffer[target + 2] = image.pixels[source];
    }
  }
  return buffer;
}

const header = canvas(150, 57);
fill(header, 0, 0, header.width, header.height, BG);
text(header, "ANIME3RB", 12, 21, 2, TEXT);
stroke(header, 118, 18, 20, 20, STRONG);
play(header, 124, 22, 7, 12, TEXT);
fill(header, 0, header.height - 3, header.width, 3, TEXT);

const sidebar = canvas(164, 314);
fill(sidebar, 0, 0, sidebar.width, sidebar.height, BG);
stroke(sidebar, 6, 6, 152, 302, LINE);
stroke(sidebar, 50, 52, 64, 64, STRONG);
play(sidebar, 73, 68, 18, 32, TEXT);
text(sidebar, "ANIME3RB", 35, 150, 2, TEXT);
fill(sidebar, 35, 196, 94, 2, LINE);
fill(sidebar, 35, 206, 70, 2, LINE);
fill(sidebar, 35, 216, 50, 2, LINE);
fill(sidebar, 0, sidebar.height - 3, sidebar.width, 3, TEXT);

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "header.bmp"), bmp(header));
writeFileSync(join(OUT, "sidebar.bmp"), bmp(sidebar));
console.log("Installer art written to", OUT);
