// Generates the Aether Backpack art:
//   utils/rp/textures/items/backpack.png              16x16 inventory icon
//   utils/rp/textures/models/armor/aether_backpack.png 64x64 worn-model atlas
//   utils/rp/models/entity/aether_backpack.geo.json    worn geometry
//
// Pure node (zlib only). Run: node tools/gen-backpack-art.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

// ---------------------------------------------------------------- png writer
const crcTable = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
const crc32 = (b) => {
  let c = -1;
  for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** tiny RGBA canvas */
class Canvas {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.px = Buffer.alloc(w * h * 4);
  }
  set(x, y, [r, g, b, a = 255]) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    this.px[i] = r;
    this.px[i + 1] = g;
    this.px[i + 2] = b;
    this.px[i + 3] = a;
  }
  get(x, y) {
    const i = (y * this.w + x) * 4;
    return [this.px[i], this.px[i + 1], this.px[i + 2], this.px[i + 3]];
  }
  rect(x, y, w, h, color) {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) this.set(xx, yy, color);
  }
}

// ---------------------------------------------------------------- palette
// High-contrast adventurer palette: warm saddle tan body, dark leather base
// and straps, brass hardware, teal energy accents.
const TAN = [178, 124, 72];
const TAN_L = [216, 168, 112];
const TAN_LL = [240, 202, 148];
const TAN_D = [124, 82, 44];
const TAN_DD = [90, 56, 30];
const LEATHER_D = [104, 68, 40];
const LEATHER_DD = [56, 34, 18];
const STRAP = [48, 32, 18];
const STEEL = [162, 170, 184];
const STEEL_D = [98, 106, 122];
const STEEL_DD = [58, 64, 78];
const STEEL_L = [216, 224, 236];
const BRASS = [228, 178, 72];
const BRASS_L = [252, 220, 128];
const BRASS_D = [150, 102, 36];
const CYAN = [92, 236, 252];
const CYAN_D = [36, 134, 162];
const CYAN_CORE = [220, 254, 255];
const OUTLINE = [34, 22, 14];

/** scale an RGB triple (per-cube tone so upper/mid/base read apart) */
const mul = (col, f) => col.slice(0, 3).map((v) => Math.max(0, Math.min(255, Math.round(v * f))));

// ================================================================ item icon
function itemIcon() {
  const c = new Canvas(16, 16);

  // grab handle loop on top
  c.set(7, 1, STRAP);
  c.set(8, 1, STRAP);
  c.set(6, 2, LEATHER_D);
  c.set(9, 2, LEATHER_D);

  // body: tapered shoulders (narrow top, wider base) so it reads as a pack
  const rows = [
    [3, 5, 10],
    [4, 4, 11],
    [5, 3, 12],
    [6, 3, 12],
    [7, 3, 12],
    [8, 3, 12],
    [9, 3, 12],
    [10, 3, 12],
    [11, 3, 12],
    [12, 4, 11],
  ];
  for (const [y, left, right] of rows) {
    for (let x = left; x <= right; x++) {
      const edge = x === left || x === right;
      c.set(x, y, edge ? LEATHER_D : TAN);
    }
  }

  // top flap band + small brass buckle (inset so the shoulders stay visible)
  for (let x = 5; x <= 10; x++) {
    c.set(x, 4, TAN_LL);
    c.set(x, 5, TAN_L);
    c.set(x, 6, LEATHER_D);
  }
  c.set(7, 5, BRASS_L);
  c.set(8, 5, BRASS);
  c.set(7, 6, BRASS_D);
  c.set(8, 6, STEEL_D);

  // centre strap running from the buckle down to the pocket
  c.set(7, 7, STRAP);
  c.set(8, 7, STRAP);

  // shoulder straps curving over the top corners, hanging down the sides
  for (let y = 5; y <= 10; y++) {
    c.set(2, y, STRAP);
    c.set(13, y, STRAP);
  }
  c.set(3, 4, STRAP);
  c.set(12, 4, STRAP);
  c.set(2, 11, LEATHER_DD);
  c.set(13, 11, LEATHER_DD);

  // outer pocket with a vertical zip and a padded highlight
  for (let y = 8; y <= 11; y++) {
    for (let x = 5; x <= 10; x++) {
      const edge = y === 8 || y === 11 || x === 5 || x === 10;
      c.set(x, y, edge ? TAN_D : TAN);
    }
  }
  c.set(6, 9, TAN_L);
  c.set(9, 10, TAN_DD);
  c.set(7, 9, STEEL_L);
  c.set(8, 9, STEEL_D);
  c.set(7, 10, STEEL_D);
  c.set(8, 10, STEEL_L);

  // base band the thrusters bolt onto
  for (let x = 4; x <= 11; x++) c.set(x, 13, LEATHER_DD);

  // two thrusters: steel nozzle, then a glowing bell below it
  for (const bx of [4, 10]) {
    c.set(bx, 14, STEEL);
    c.set(bx + 1, 14, STEEL_L);
    c.set(bx, 15, CYAN);
    c.set(bx + 1, 15, CYAN_CORE);
  }

  // outline pass so the icon reads on any background
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      if (c.get(x, y)[3] !== 0) continue;
      const near = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ].some(([dx, dy]) => {
        const n = c.get(x + dx, y + dy);
        return n[3] !== 0 && !(n[0] === CYAN[0] && n[1] === CYAN[1]);
      });
      if (near) c.set(x, y, OUTLINE);
    }
  }
  return c;
}

// ================================================================ worn model
// Backpack sits on the player's back (z grows away from the body). Body is a
// tall tapered pack with a rounded crown, outer pocket, flap, two vertical
// straps and a pair of thruster nozzles under the base.
const CUBES = [
  { name: "crown", origin: [-2, 22.4, 2.5], size: [4, 1.6, 2.4], uv: [0, 0], style: "body" },
  { name: "upper", origin: [-3, 19.6, 2.2], size: [6, 2.8, 3], uv: [0, 8], style: "body" },
  { name: "mid", origin: [-3.5, 15.4, 2], size: [7, 4.2, 3.4], uv: [0, 18], style: "body" },
  { name: "base", origin: [-3, 13.2, 2.2], size: [6, 2.2, 3], uv: [0, 30], style: "base" },
  { name: "flap", origin: [-3.1, 20.4, 5.2], size: [6.2, 2.4, 0.6], uv: [0, 40], style: "flap" },
  { name: "pocket", origin: [-2.1, 15.4, 5.4], size: [4.2, 3.6, 1], uv: [0, 48], style: "pocket" },
  { name: "strap_l", origin: [-2.9, 15.6, 5.35], size: [0.7, 4.6, 0.35], uv: [32, 0], style: "strap" },
  { name: "strap_r", origin: [2.2, 15.6, 5.35], size: [0.7, 4.6, 0.35], uv: [32, 0], style: "strap" },
  { name: "jet_l", origin: [-2.8, 11.1, 2.7], size: [1.8, 2.1, 1.8], uv: [32, 10], style: "metal" },
  { name: "jet_r", origin: [1, 11.1, 2.7], size: [1.8, 2.1, 1.8], uv: [32, 10], style: "metal" },
  { name: "bell_l", origin: [-2.5, 10.2, 3], size: [1.2, 0.9, 1.2], uv: [32, 24], style: "glow" },
  { name: "bell_r", origin: [1.3, 10.2, 3], size: [1.2, 0.9, 1.2], uv: [32, 24], style: "glow" },
];

/** the six face rectangles of a Bedrock box-UV net (standard layout) */
// Cube sizes are fractional, so every face is snapped outwards to whole pixels
// (floor start, ceil end). That paints a 1px bleed margin around the sampled
// area and stops the game/preview from reading empty atlas pixels as seams.
function faceRects(size, uv) {
  const [w, h, d] = size;
  const [u, v] = uv;
  const R = (u0, v0, fw, fh) => {
    const x = Math.floor(u0);
    const y = Math.floor(v0);
    return [x, y, Math.ceil(u0 + fw) - x, Math.ceil(v0 + fh) - y];
  };
  return {
    top: R(u + d, v, w, d),
    bottom: R(u + d + w, v, w, d),
    east: R(u, v + d, d, h),
    west: R(u + d + w, v + d, d, h),
    north: R(u + d, v + d, w, h),
    south: R(u + d + w + d, v + d, w, h),
  };
}

function armorAtlas() {
  const c = new Canvas(64, 64);
  const px = (x, y, col) => c.set(x, y, col);

  // Fill one face, then add a crisp 1px dark seam (OUTLINE on the big faces,
  // the face's own dark tone on 2px slivers so they keep their base colour)
  // plus a 1px light bevel on the top/left. Returns the usable interior box.
  const face = (rect, base, light, dark) => {
    const [x, y, w, h] = rect;
    if (w < 1 || h < 1) return null;
    c.rect(x, y, w, h, base);
    const seam = w >= 3 && h >= 4 ? OUTLINE : dark;
    if (h >= 2) {
      for (let xx = x; xx < x + w; xx++) {
        px(xx, y, light);
        px(xx, y + h - 1, seam);
      }
    }
    if (w >= 2) {
      for (let yy = y; yy < y + h; yy++) {
        px(x, yy, light);
        px(x + w - 1, yy, seam);
      }
    }
    const ix = w >= 3 ? x + 1 : x;
    const iy = h >= 3 ? y + 1 : y;
    const iw = w >= 3 ? w - 2 : w;
    const ih = h >= 3 ? h - 2 : h;
    return { x, y, w, h, ix, iy, iw, ih };
  };

  // --- body cubes (crown / upper / mid): tone varies so the stack reads ---
  const bodyFace = (rect, tone, name) => {
    const a = face(rect, mul(TAN, tone), mul(TAN_L, tone), mul(TAN_D, tone));
    if (!a) return;
    if (name === "top" || name === "bottom") {
      // padded panel: a broken stitched cross seam
      if (a.iw >= 4) {
        for (let xx = a.ix + 1; xx < a.ix + a.iw - 1; xx += 2) px(xx, a.iy + (a.ih >> 1), mul(TAN_D, tone));
      }
      return;
    }
    // horizontal teal energy stripe near the bottom of every side face
    if (a.iw >= 1 && a.ih >= 1 && rect[3] >= 3) {
      const sy = a.iy + a.ih - 1;
      for (let xx = a.ix; xx < a.ix + a.iw; xx++) {
        const edge = a.iw < 3 || xx === a.ix || xx === a.ix + a.iw - 1;
        px(xx, sy, edge ? CYAN_D : CYAN);
      }
      if (a.iw >= 3) px(a.ix + (a.iw >> 1), sy, CYAN_CORE);
    }
    // stitch marks on the row above the stripe
    if (a.ih >= 2 && a.iw >= 3) {
      for (let xx = a.ix + 1; xx < a.ix + a.iw - 1; xx += 2) px(xx, a.iy, mul(TAN_DD, tone));
    }
  };

  // --- base: dark leather belt with brass corner rivets ---
  const baseFace = (rect, name) => {
    const a = face(rect, LEATHER_D, TAN_D, LEATHER_DD);
    if (!a) return;
    if (name === "north" || name === "south") {
      if (rect[2] >= 6) {
        px(a.x + 1, a.y, BRASS);
        px(a.x + a.w - 2, a.y, BRASS);
      }
    }
  };

  // --- flap: bright tan flap, brass buckle + steel rivets on both long faces ---
  const flapFace = (rect, name) => {
    const a = face(rect, TAN_L, TAN_LL, TAN_D);
    if (!a) return;
    if (name !== "north" && name !== "south") return;
    const [x, y, w, h] = rect;
    if (w < 6 || h < 2) return;
    const bx = x + (w >> 1);
    px(bx - 1, y, BRASS);
    px(bx, y, BRASS_L);
    px(bx - 1, y + 1, BRASS_D);
    px(bx, y + 1, BRASS_D);
    px(bx - 2, y, STEEL_L);
    px(bx + 1, y, STEEL_D);
  };

  // --- pocket: outlined padded panel with a highlight + vertical zip ---
  const pocketFace = (rect, name) => {
    const a = face(rect, TAN, TAN_LL, TAN_D);
    if (!a) return;
    if (name === "north" || name === "south") {
      if (a.iw >= 2 && a.ih >= 2) {
        px(a.ix, a.iy, TAN_LL);
        px(a.ix + 1, a.iy, STEEL_L);
        px(a.ix, a.iy + 1, TAN_D);
        px(a.ix + 1, a.iy + 1, STEEL_D);
      }
      return;
    }
    // side sliver: stitches down the edge
    if (a.w === 1) {
      for (let yy = a.y + 1; yy < a.y + a.h - 1; yy += 2) px(a.x, yy, STRAP);
    }
  };

  // --- strap: near-black leather with a brass stud ---
  const strapFace = (rect) => {
    const a = face(rect, STRAP, mul(STRAP, 1.6), LEATHER_DD);
    if (!a || a.w !== 1) return;
    for (let yy = a.y + 1; yy < a.y + a.h - 1; yy += 2) px(a.x, yy, LEATHER_D);
    px(a.x, a.y + (a.h >> 1), BRASS);
  };

  // --- jets: brushed steel nozzle, glowing teal mouth underneath ---
  const metalFace = (rect, name) => {
    const [x, y, w, h] = rect;
    if (w < 1 || h < 1) return;
    if (name === "bottom") {
      px(x, y, CYAN_CORE);
      if (w > 1) px(x + 1, y, CYAN);
      if (h > 1) px(x, y + 1, CYAN);
      if (w > 1 && h > 1) px(x + 1, y + 1, CYAN_D);
      return;
    }
    const a = face(rect, STEEL, STEEL_L, STEEL_DD);
    if (!a) return;
    // nozzle band around the rim
    if (a.w >= 2 && a.h >= 2) {
      px(a.x + a.w - 1, a.y, STEEL_D);
      px(a.x, a.y + a.h - 1, STEEL_D);
    }
  };

  // --- thruster bell: hot cyan core, deep teal rims ---
  const glowFace = (rect, name) => {
    const [x, y, w, h] = rect;
    if (w < 1 || h < 1) return;
    const col = name === "top" || name === "bottom" ? CYAN_CORE : name === "east" || name === "south" ? CYAN_D : CYAN;
    c.rect(x, y, w, h, col);
  };

  const TONE = { crown: 1.14, upper: 1.04, mid: 0.93 };
  for (const cube of CUBES) {
    const faces = faceRects(cube.size, cube.uv);
    for (const [name, rect] of Object.entries(faces)) {
      switch (cube.style) {
        case "body":
          bodyFace(rect, TONE[cube.name] ?? 1, name);
          break;
        case "base":
          baseFace(rect, name);
          break;
        case "flap":
          flapFace(rect, name);
          break;
        case "pocket":
          pocketFace(rect, name);
          break;
        case "strap":
          strapFace(rect);
          break;
        case "metal":
          metalFace(rect, name);
          break;
        case "glow":
          glowFace(rect, name);
          break;
        default:
          break;
      }
    }
  }
  return c;
}

// The worn model is authored in player space (feet at y=0, pack on the back).
// The set-down entity needs the same cubes moved to the ground and centred on
// the entity origin, scaled to about 1 block tall.
const GROUND_OFFSET_Y = 10.2;
const GROUND_OFFSET_Z = 4.2;
const GROUND_SCALE = 0.7;

function groundCube(cube) {
  const r = (v) => Math.round(v * 100) / 100;
  return {
    origin: [
      r(cube.origin[0] * GROUND_SCALE),
      r((cube.origin[1] - GROUND_OFFSET_Y) * GROUND_SCALE),
      r((cube.origin[2] - GROUND_OFFSET_Z) * GROUND_SCALE),
    ],
    size: cube.size.map((s) => r(s * GROUND_SCALE)),
    uv: cube.uv,
  };
}

function geometry() {
  return JSON.stringify({
    format_version: "1.12.0",
    "minecraft:geometry": [
      {
        description: {
          identifier: "geometry.aether_backpack",
          texture_width: 64,
          texture_height: 64,
          visible_bounds_width: 3,
          visible_bounds_height: 3,
          visible_bounds_offset: [0, 1.2, 0],
        },
        bones: [
          {
            name: "body",
            pivot: [0, 24, 0],
            cubes: CUBES.map((cube) => ({ origin: cube.origin, size: cube.size, uv: cube.uv })),
          },
        ],
      },
      {
        description: {
          identifier: "geometry.aether_backpack_ground",
          texture_width: 64,
          texture_height: 64,
          visible_bounds_width: 2,
          visible_bounds_height: 2,
          visible_bounds_offset: [0, 0.6, 0],
        },
        bones: [
          {
            name: "body",
            pivot: [0, 0, 0],
            cubes: CUBES.map(groundCube),
          },
        ],
      },
    ],
  });
}

// ---------------------------------------------------------------- write files
const rp = path.resolve(import.meta.dirname, "..", "utils", "rp");
const outs = [
  [path.join(rp, "textures", "items", "backpack.png"), itemIcon()],
  [path.join(rp, "textures", "models", "armor", "aether_backpack.png"), armorAtlas()],
];
for (const [file, canvas] of outs) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const png = encodePng(canvas.w, canvas.h, canvas.px);
  fs.writeFileSync(file, png);
  console.log(`wrote ${path.relative(process.cwd(), file)} (${canvas.w}x${canvas.h}, ${png.length} bytes)`);
}
const geoFile = path.join(rp, "models", "entity", "aether_backpack.geo.json");
fs.mkdirSync(path.dirname(geoFile), { recursive: true });
fs.writeFileSync(geoFile, geometry());
console.log(`wrote ${path.relative(process.cwd(), geoFile)}`);
