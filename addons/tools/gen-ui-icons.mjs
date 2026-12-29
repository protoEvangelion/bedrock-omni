// Writes custom 16x16 pixel-art UI icons for the backpack chest form:
//   utils/rp/textures/ui/bp_back.png  (left arrow)
//   utils/rp/textures/ui/bp_cog.png   (settings gear)
// Pure node, no deps.  node tools/gen-ui-icons.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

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
const encode = (W, H, px) => {
  const raw = Buffer.alloc((W * 4 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 4 + 1)] = 0;
    px.copy(raw, y * (W * 4 + 1) + 1, y * W * 4, (y + 1) * W * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};
const mk = () => {
  const W = 16, H = 16, px = Buffer.alloc(W * H * 4);
  const set = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 4;
    px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a;
  };
  return { W, H, px, set };
};
const draw = (grid, art, palette, ox = 0, oy = 0) => {
  art.forEach((row, y) => [...row].forEach((ch, x) => {
    const col = palette[ch];
    if (col) grid.set(ox + x, oy + y, ...col);
  }));
};

const outDir = path.resolve(import.meta.dirname, "..", "utils", "rp", "textures", "ui");
fs.mkdirSync(outDir, { recursive: true });

const dn = [42, 48, 58, 255];
const metal = [168, 176, 188, 255];
const metalHi = [206, 214, 226, 255];
const metalLo = [112, 120, 134, 255];
const dark = dn;

// ---- back arrow -----------------------------------------------------------
// Chunky 16x16 Minecraft-style back arrow: tip on the left (x=2, y=8),
// vertical-backed chevron head, thick 5px shaft out to x=13, 1px near-black
// outline all around (so the shape spans cols 1..14, rows 2..14).
const back = mk();
const ARROW_OUTLINE = [26, 20, 14, 255];
const ARROW_FILL = [244, 238, 220, 255]; // cream
const ARROW_SHADE = [198, 190, 170, 255]; // subtle grey on the lower half
const ARROW_HI = [255, 252, 240, 255]; // 1px top highlight

const inArrow = (x, y) => {
  const dy = Math.abs(y - 8);
  if (dy > 5) return false;
  const headLeft = 2 + dy; // apex at (2,8), widens 1px per row
  if (y >= 3 && y <= 13 && x >= headLeft && x <= 7) return true;
  const shaft = x >= 7 && x <= 13 && y >= 6 && y <= 10;
  return shaft;
};

// fill first, then paint the outline on every empty 4-neighbour of the shape
for (let y = 0; y < 16; y++) {
  for (let x = 0; x < 16; x++) {
    if (!inArrow(x, y)) continue;
    const col = y >= 9 ? ARROW_SHADE : y <= 7 && !inArrow(x, y - 1) ? ARROW_HI : ARROW_FILL;
    back.set(x, y, ...col);
  }
}
for (let y = 0; y < 16; y++) {
  for (let x = 0; x < 16; x++) {
    if (inArrow(x, y)) continue;
    const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => inArrow(x + dx, y + dy));
    if (near) back.set(x, y, ...ARROW_OUTLINE);
  }
}

// ---- gear -----------------------------------------------------------------
const cog = mk();
const gearCell = (x, y) => {
  // 8 rectangular teeth + body disc, with a round centre hole
  const inRect = (x0, x1, y0, y1) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  const teeth =
    inRect(6, 9, 1, 4) ||
    inRect(6, 9, 11, 14) ||
    inRect(1, 4, 6, 9) ||
    inRect(11, 14, 6, 9) ||
    inRect(3, 5, 3, 5) ||
    inRect(10, 12, 3, 5) ||
    inRect(3, 5, 10, 12) ||
    inRect(10, 12, 10, 12);
  const dx = x - 7.5, dy = y - 7.5;
  const d = Math.hypot(dx, dy);
  if (d <= 1.9) return false;
  if (d <= 4.9) return true;
  return teeth && d <= 6.9;
};
const engaged = new Uint8Array(256);
for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (gearCell(x, y)) engaged[y * 16 + x] = 1;
for (let y = 0; y < 16; y++) {
  for (let x = 0; x < 16; x++) {
    if (!engaged[y * 16 + x]) continue;
    const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([ax, ay]) => {
      const nx = x + ax, ny = y + ay;
      return nx >= 0 && ny >= 0 && nx < 16 && ny < 16 && !engaged[ny * 16 + nx];
    });
    const dx = x - 7.5, dy = y - 7.5;
    if (nb) cog.set(x, y, ...dark);
    else if (dx + dy < -3) cog.set(x, y, ...metalHi);
    else if (dx + dy > 3) cog.set(x, y, ...metalLo);
    else cog.set(x, y, ...metal);
  }
}

fs.writeFileSync(path.join(outDir, "bp_back.png"), encode(back.W, back.H, back.px));
fs.writeFileSync(path.join(outDir, "bp_cog.png"), encode(cog.W, cog.H, cog.px));
console.log("wrote bp_back.png, bp_cog.png");
