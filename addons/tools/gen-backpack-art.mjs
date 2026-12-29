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
  /** fill + rounded edge shading so a face reads as a padded panel */
  panel(x, y, w, h, base, light, dark) {
    this.rect(x, y, w, h, base);
    for (let yy = y; yy < y + h; yy++) {
      this.set(x, yy, light);
      this.set(x + w - 1, yy, dark);
    }
    for (let xx = x; xx < x + w; xx++) {
      this.set(xx, y, light);
      this.set(xx, y + h - 1, dark);
    }
  }
}

// ---------------------------------------------------------------- palette
const TAN = [166, 122, 74];
const TAN_L = [198, 152, 98];
const TAN_D = [128, 90, 52];
const LEATHER_D = [92, 63, 38];
const LEATHER_DD = [62, 41, 24];
const STRAP = [74, 52, 34];
const STEEL = [150, 156, 166];
const STEEL_D = [100, 106, 118];
const STEEL_L = [190, 196, 206];
const BRASS = [214, 168, 72];
const CYAN = [96, 226, 240];
const CYAN_D = [48, 148, 168];
const CYAN_CORE = [200, 250, 255];
const OUTLINE = [34, 24, 16];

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
    c.set(x, 4, TAN_L);
    c.set(x, 5, TAN_L);
    c.set(x, 6, LEATHER_D);
  }
  c.set(7, 5, BRASS);
  c.set(8, 5, BRASS);
  c.set(7, 6, STEEL_D);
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

  // outer pocket with a vertical zip
  for (let y = 8; y <= 11; y++) {
    for (let x = 5; x <= 10; x++) {
      const edge = y === 8 || y === 11 || x === 5 || x === 10;
      c.set(x, y, edge ? TAN_D : TAN);
    }
  }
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

/** the six face rectangles of a Bedrock box-UV net */
function faceRects(size, uv) {
  const [w, h, d] = size;
  const [u, v] = uv;
  const W = (x) => Math.round(x);
  const H = (y) => Math.round(y);
  return {
    top: [W(u + d), H(v), W(w), H(d)],
    bottom: [W(u + d + w), H(v), W(w), H(d)],
    east: [W(u), H(v + d), W(d), H(h)],
    west: [W(u + d + 2 * w), H(v + d), W(d), H(h)],
    north: [W(u + d), H(v + d), W(w), H(h)],
    south: [W(u + d + w + d), H(v + d), W(w), H(h)],
  };
}

function armorAtlas() {
  const c = new Canvas(64, 64);
  const paint = (rect, base, light, dark) => {
    const [x, y, w, h] = rect;
    if (w < 1 || h < 1) return;
    c.panel(x, y, w, h, base, light, dark);
  };
  for (const cube of CUBES) {
    const faces = faceRects(cube.size, cube.uv);
    switch (cube.style) {
      case "body":
        for (const [name, rect] of Object.entries(faces)) {
          paint(rect, TAN, TAN_L, TAN_D);
          // horizontal stitching across the side faces
          if (name === "east" || name === "west") {
            const [x, y, w, h] = rect;
            for (let xx = x + 1; xx < x + w - 1; xx += 2) c.set(xx, y + Math.floor(h / 2), TAN_D);
          }
        }
        break;
      case "base":
        for (const rect of Object.values(faces)) paint(rect, LEATHER_D, TAN_D, LEATHER_DD);
        break;
      case "flap": {
        for (const [name, rect] of Object.entries(faces)) {
          paint(rect, TAN_L, TAN_L, TAN_D);
          if (name === "north") {
            const [x, y, w, h] = rect;
            const bx = x + Math.floor(w / 2) - 1;
            c.rect(bx, y + Math.floor(h / 2) - 1, 2, 2, BRASS);
          }
        }
        break;
      }
      case "pocket": {
        for (const [name, rect] of Object.entries(faces)) {
          paint(rect, TAN, TAN_L, TAN_D);
          if (name === "north") {
            const [x, y, w, h] = rect;
            const mx = x + Math.floor(w / 2);
            for (let yy = y + 1; yy < y + h - 1; yy++) c.set(mx, yy, yy % 2 ? STEEL_L : STEEL_D);
          }
        }
        break;
      }
      case "strap":
        for (const rect of Object.values(faces)) paint(rect, STRAP, STRAP, LEATHER_DD);
        break;
      case "metal":
        for (const [name, rect] of Object.entries(faces)) {
          paint(rect, STEEL, STEEL_L, STEEL_D);
          const [x, y, w, h] = rect;
          // nozzle banding
          if (name === "east" || name === "west" || name === "north" || name === "south") {
            for (let xx = x; xx < x + w; xx++) {
              c.set(xx, y + 1, STEEL_L);
              c.set(xx, y + h - 2, STEEL_D);
            }
          }
        }
        break;
      case "glow":
        for (const rect of Object.values(faces)) paint(rect, CYAN, CYAN_CORE, CYAN_D);
        break;
      default:
        break;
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
