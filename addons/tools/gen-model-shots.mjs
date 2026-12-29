// Renders every RP model (Bedrock box-UV geometry) to four static PNG
// snapshots - front, back, side, top - for the preview storybook page.
// Pure software rasteriser (no browser, no three.js).
//
//   node tools/gen-model-shots.mjs
//   -> tests/preview/.cache/models/<id>-<angle>.png
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const rp = path.resolve(here, "../utils/rp");
const outDir = path.resolve(here, "../tests/preview/.cache/models");

const MODELS = [
  { id: "backpack", geo: "models/entity/aether_backpack.geo.json", texture: "textures/models/armor/aether_backpack.png" },
  { id: "jetpack", geo: "models/entity/jetpack.geo.json", texture: "textures/models/armor/jetpack.png" },
  { id: "box", geo: "models/entity/boxstore.geo.json", texture: "textures/entity/boxstore.png" },
  { id: "trashcan", geo: "models/entity/trashcan.geo.json", texture: "textures/entity/trashcan.png" },
  { id: "chunkloader", geo: "models/entity/chunkminion.geo.json", texture: "textures/entity/chunkminion.png" },
  { id: "aquarium", geo: "models/entity/jellyfish.geo.json", texture: "textures/entity/jellyfish.png" },
];

const ANGLES = [
  { name: "front", yaw: 180, pitch: 12 },
  { name: "back", yaw: 0, pitch: 12 },
  { name: "side", yaw: 270, pitch: 12 },
  { name: "top", yaw: 180, pitch: 82 },
];

// ---------------------------------------------------------------- PNG in/out
function decodePng(b) {
  let pos = 8;
  let ihdr = null;
  const idat = [];
  let palette = null;
  while (pos < b.length) {
    const len = b.readUInt32BE(pos);
    const type = b.toString("ascii", pos + 4, pos + 8);
    const data = b.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") ihdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), depth: data[8], color: data[9] };
    else if (type === "PLTE") palette = data;
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ihdr.color];
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = ihdr.w * ch;
  const prev = Buffer.alloc(stride);
  const cur = Buffer.alloc(stride);
  const out = Buffer.alloc(ihdr.w * ihdr.h * 4);
  let rp2 = 0;
  for (let y = 0; y < ihdr.h; y++) {
    const f = raw[rp2++];
    raw.copy(cur, 0, rp2, rp2 + stride);
    rp2 += stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? cur[i - ch] : 0;
      const bb = prev[i];
      const c = i >= ch ? prev[i - ch] : 0;
      let v = cur[i];
      if (f === 1) v = (v + a) & 255;
      else if (f === 2) v = (v + bb) & 255;
      else if (f === 3) v = (v + ((a + bb) >> 1)) & 255;
      else if (f === 4) {
        const p = a + bb - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - bb);
        const pc = Math.abs(p - c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? bb : c)) & 255;
      }
      cur[i] = v;
    }
    for (let x = 0; x < ihdr.w; x++) {
      const o = (y * ihdr.w + x) * 4;
      if (ihdr.color === 3) {
        const idx = cur[x] * 3;
        out[o] = palette[idx];
        out[o + 1] = palette[idx + 1];
        out[o + 2] = palette[idx + 2];
        out[o + 3] = 255;
      } else if (ihdr.color === 6) {
        out[o] = cur[x * 4];
        out[o + 1] = cur[x * 4 + 1];
        out[o + 2] = cur[x * 4 + 2];
        out[o + 3] = cur[x * 4 + 3];
      } else if (ihdr.color === 2) {
        out[o] = cur[x * 3];
        out[o + 1] = cur[x * 3 + 1];
        out[o + 2] = cur[x * 3 + 2];
        out[o + 3] = 255;
      } else if (ihdr.color === 4) {
        out[o] = out[o + 1] = out[o + 2] = cur[x * 2];
        out[o + 3] = cur[x * 2 + 1];
      } else {
        out[o] = out[o + 1] = out[o + 2] = cur[x];
        out[o + 3] = 255;
      }
    }
    prev.set(cur);
  }
  return { w: ihdr.w, h: ihdr.h, data: out };
}

const crcT = (() => {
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
  for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8);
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

// ---------------------------------------------------------------- geometry
function facesOf(cube) {
  const [ox, oy, oz] = cube.origin;
  const [sw, sh, sd] = cube.size;
  const [u, v] = cube.uv;
  const x0 = ox,
    x1 = ox + sw;
  const y0 = oy,
    y1 = oy + sh;
  const z0 = oz,
    z1 = oz + sd;
  const rect = (fu, fv, fw, fh) => ({ fu, fv, fw, fh });
  return [
    { pts: [[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1]], uv: rect(u, v + sd, sd, sh), n: [1, 0, 0] },
    { pts: [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]], uv: rect(u + sd + sw, v + sd, sd, sh), n: [-1, 0, 0] },
    { pts: [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], uv: rect(u + sd, v, sw, sd), n: [0, 1, 0] },
    { pts: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], uv: rect(u + sd + sw, v, sw, sd), n: [0, -1, 0] },
    { pts: [[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]], uv: rect(u + sd, v + sd, sw, sh), n: [0, 0, 1] },
    { pts: [[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0]], uv: rect(u + sd + sw + sd, v + sd, sw, sh), n: [0, 0, -1] },
  ];
}

function cubesOf(geo) {
  const g = geo["minecraft:geometry"][0];
  const out = [];
  const walk = (bones, off) => {
    for (const b of bones ?? []) {
      const [bx, by, bz] = b.pivot ?? [0, 0, 0];
      for (const c of b.cubes ?? []) {
        const origin = [c.origin[0] + off[0], c.origin[1] + off[1], c.origin[2] + off[2]];
        out.push({ ...c, origin });
      }
      walk(b.bones, [off[0], off[1], off[2]]);
    }
  };
  walk(g.bones, [0, 0, 0]);
  return out;
}

const W = 320;
const H = 320;

function render(cubes, atlas, yawDeg, pitchDeg) {
  const img = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    img[i * 4] = 24;
    img[i * 4 + 1] = 27;
    img[i * 4 + 2] = 33;
    img[i * 4 + 3] = 255;
  }
  let minX = 1e9,
    maxX = -1e9,
    minY = 1e9,
    maxY = -1e9,
    minZ = 1e9,
    maxZ = -1e9;
  for (const c of cubes) {
    for (const [x, y, z] of [
      [c.origin[0], c.origin[1], c.origin[2]],
      [c.origin[0] + c.size[0], c.origin[1] + c.size[1], c.origin[2] + c.size[2]],
    ]) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1);
  const S = (W * 0.78) / span;

  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;
  const rot = ([x, y, z]) => {
    const dx = x - cx,
      dy = y - cy,
      dz = z - cz;
    const sx = Math.cos(yaw),
      sy = Math.sin(yaw);
    const x1 = dx * sx + dz * sy;
    const z1 = -dx * sy + dz * sx;
    const cp = Math.cos(pitch),
      sp = Math.sin(pitch);
    const y1 = dy * cp - z1 * sp;
    const z2 = dy * sp + z1 * cp;
    return [x1, y1, z2];
  };
  const project = (p) => {
    const [x, y, z] = rot(p);
    return [W / 2 + x * S, H / 2 - y * S, z];
  };
  const shade = (n) => {
    const r = rot(n);
    const dot = Math.max(0, r[0] * 0.4 + r[1] * 0.7 + r[2] * 0.6);
    return 0.6 + 0.4 * dot;
  };
  const sample = (u, v) => {
    const x = Math.max(0, Math.min(atlas.w - 1, Math.floor(u)));
    const y = Math.max(0, Math.min(atlas.h - 1, Math.floor(v)));
    const i = (y * atlas.w + x) * 4;
    return [atlas.data[i], atlas.data[i + 1], atlas.data[i + 2], atlas.data[i + 3]];
  };
  const fill = (p0, p1, p2, uv0, uv1, uv2, bright) => {
    const minPx = Math.max(0, Math.floor(Math.min(p0[0], p1[0], p2[0])));
    const maxPx = Math.min(W - 1, Math.ceil(Math.max(p0[0], p1[0], p2[0])));
    const minPy = Math.max(0, Math.floor(Math.min(p0[1], p1[1], p2[1])));
    const maxPy = Math.min(H - 1, Math.ceil(Math.max(p0[1], p1[1], p2[1])));
    const area = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1]);
    if (Math.abs(area) < 1e-6) return;
    for (let y = minPy; y <= maxPy; y++) {
      for (let x = minPx; x <= maxPx; x++) {
        const px = x + 0.5,
          py = y + 0.5;
        const w0 = ((p1[0] - px) * (p2[1] - py) - (p2[0] - px) * (p1[1] - py)) / area;
        const w1 = ((p2[0] - px) * (p0[1] - py) - (p0[0] - px) * (p2[1] - py)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < -0.001 || w1 < -0.001 || w2 < -0.001) continue;
        const u = uv0[0] * w0 + uv1[0] * w1 + uv2[0] * w2;
        const v = uv0[1] * w0 + uv1[1] * w1 + uv2[1] * w2;
        const c = sample(u, v);
        if (c[3] < 8) continue;
        const o = (y * W + x) * 4;
        img[o] = Math.min(255, c[0] * bright);
        img[o + 1] = Math.min(255, c[1] * bright);
        img[o + 2] = Math.min(255, c[2] * bright);
        img[o + 3] = 255;
      }
    }
  };

  const all = [];
  for (const cube of cubes) {
    for (const face of facesOf(cube)) {
      const proj = face.pts.map(project);
      const depth = proj.reduce((s, p) => s + p[2], 0) / proj.length;
      const { fu, fv, fw, fh } = face.uv;
      all.push({
        proj,
        depth,
        bright: shade(face.n),
        uvs: [
          [fu, fv],
          [fu + fw, fv],
          [fu + fw, fv + fh],
          [fu, fv + fh],
        ],
        visible: rot(face.n)[2] < 0,
      });
    }
  }
  all.sort((a, b) => a.depth - b.depth);
  for (const f of all) {
    if (!f.visible) continue;
    const [p0, p1, p2, p3] = f.proj;
    fill(p0, p1, p2, f.uvs[0], f.uvs[1], f.uvs[2], f.bright);
    fill(p0, p2, p3, f.uvs[0], f.uvs[2], f.uvs[3], f.bright);
  }
  return encodePng(W, H, img);
}

fs.mkdirSync(outDir, { recursive: true });
for (const m of MODELS) {
  const geoPath = path.join(rp, m.geo);
  const texPath = path.join(rp, m.texture);
  if (!fs.existsSync(geoPath) || !fs.existsSync(texPath)) {
    console.log("skip", m.id, "(missing geo or texture)");
    continue;
  }
  const cubes = cubesOf(JSON.parse(fs.readFileSync(geoPath, "utf8")));
  const atlas = decodePng(fs.readFileSync(texPath));
  for (const a of ANGLES) {
    fs.writeFileSync(path.join(outDir, `${m.id}-${a.name}.png`), render(cubes, atlas, a.yaw, a.pitch));
  }
  console.log("rendered", m.id, "x4 angles");
}
console.log("shots in", outDir);
