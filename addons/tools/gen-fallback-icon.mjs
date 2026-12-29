// Writes utils/rp/textures/ui/bp_unknown_item.png: a 16x16 slot placeholder
// used when an item has no flat vanilla texture (3D block models, education
// items). Pure node, no deps: raw RGBA rows -> zlib -> PNG chunks.
//
//   node tools/gen-fallback-icon.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const W = 16;
const H = 16;
const px = Buffer.alloc(W * H * 4);

const set = (x, y, r, g, b, a = 255) => {
  const i = (y * W + x) * 4;
  px[i] = r;
  px[i + 1] = g;
  px[i + 2] = b;
  px[i + 3] = a;
};

// dark slate tile with a lighter border and a small chest-like mark in the middle
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const edge = x === 0 || y === 0 || x === W - 1 || y === H - 1;
    const inner = x === 1 || y === 1 || x === W - 2 || y === H - 2;
    if (edge) set(x, y, 120, 132, 148);
    else if (inner) set(x, y, 44, 52, 64);
    else set(x, y, 66, 76, 90);
  }
}
// a simple question-mark-ish glyph
const glyph = [
  "  ####  ",
  " ##  ## ",
  "     ## ",
  "   ###  ",
  "   ##   ",
  "        ",
  "   ##   ",
];
glyph.forEach((row, gy) => {
  [...row].forEach((c, gx) => {
    if (c === "#") set(4 + gx, 4 + gy, 226, 232, 240);
  });
});

const raw = Buffer.alloc((W * 4 + 1) * H);
for (let y = 0; y < H; y++) {
  raw[y * (W * 4 + 1)] = 0; // filter: none
  px.copy(raw, y * (W * 4 + 1) + 1, y * W * 4, (y + 1) * W * 4);
}

const crcTable = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = -1;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

const out = path.resolve(import.meta.dirname, "..", "utils", "rp", "textures", "ui", "bp_unknown_item.png");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, png);
console.log(`wrote ${out} (${png.length} bytes)`);

// bp_blank.png: a fully transparent 8x8 tile, used as the imageDetails src for
// text-only buttons in an icon grid so they keep the same row height as slots.
const BW = 8;
const bhdr = Buffer.alloc(13);
bhdr.writeUInt32BE(BW, 0);
bhdr.writeUInt32BE(BW, 4);
bhdr[8] = 8;
bhdr[9] = 6;
const braw = Buffer.alloc((BW * 4 + 1) * BW);
const blank = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", bhdr),
  chunk("IDAT", zlib.deflateSync(braw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);
const blankOut = path.resolve(import.meta.dirname, "..", "utils", "rp", "textures", "ui", "bp_blank.png");
fs.writeFileSync(blankOut, blank);
console.log(`wrote ${blankOut} (${blank.length} bytes)`);
