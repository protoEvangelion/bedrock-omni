import { Canvas, savePNG } from "./png.mjs";

const ROOT = "jetpack";
const BP = `${ROOT}/bp`;
const RP = `${ROOT}/rp`;

// Palette - dark gunmetal shell, cyan reactor lights, orange exhaust glow.
const OUTLINE = [12, 14, 18, 255];
const STEEL_HI = [176, 186, 198, 255];
const STEEL = [122, 132, 146, 255];
const STEEL_LO = [78, 86, 98, 255];
const STEEL_DK = [46, 52, 62, 255];
const CYAN = [86, 236, 255, 255];
const CYAN_DK = [26, 132, 158, 255];
const ORANGE = [255, 158, 48, 255];
const ORANGE_HI = [255, 226, 140, 255];
const EMBER = [190, 74, 18, 255];

function metalPanel(c, x, y, w, h) {
  c.vgrad(x, y, w, h, STEEL, STEEL_DK);
  c.frame(x, y, w, h, OUTLINE);
}

// ---------------------------------------------------------------- item icon
function itemIcon(size = 32) {
  const c = new Canvas(size, size);
  const s = size / 32; // scale factor for bigger exports
  const P = (x, y, w, h, col) => c.rect(x * s, y * s, w * s, h * s, col);
  const R = (x, y, w, h, col) => c.rect(x * s, y * s, w * s, h * s, col);
  const F = (x, y, w, h, col) => c.frame(x * s, y * s, w * s, h * s, col);

  // shoulder straps
  P(9, 3, 3, 5, STEEL_LO);
  P(20, 3, 3, 5, STEEL_LO);
  P(9, 3, 3, 1, STEEL_HI);
  P(20, 3, 3, 1, STEEL_HI);

  // main pack body
  R(8, 6, 16, 14, STEEL_DK);
  R(9, 7, 14, 12, STEEL);
  F(9, 7, 14, 12, OUTLINE);
  // top vent slats
  for (let i = 0; i < 4; i++) P(11 + i * 3, 9, 2, 3, STEEL_DK);
  // reactor core
  P(14, 13, 4, 4, CYAN_DK);
  P(15, 14, 2, 2, CYAN);
  P(15, 14, 1, 1, [255, 255, 255, 255]);
  // side bolts
  P(10, 16, 1, 1, STEEL_HI);
  P(21, 16, 1, 1, STEEL_HI);

  // thruster nacelles
  for (const nx of [4, 22]) {
    R(nx, 9, 6, 11, STEEL_DK);
    R(nx + 1, 10, 4, 9, STEEL_LO);
    F(nx + 1, 10, 4, 9, OUTLINE);
    P(nx + 2, 11, 2, 2, STEEL_HI);
    // nozzle
    R(nx, 19, 6, 3, OUTLINE);
    R(nx + 1, 20, 4, 2, [90, 40, 20, 255]);
    // exhaust
    P(nx + 1, 22, 4, 3, ORANGE);
    P(nx + 2, 24, 2, 4, ORANGE_HI);
    P(nx + 2, 27, 2, 1, EMBER);
  }

  // bottom heat shield
  R(9, 20, 14, 3, STEEL_LO);
  F(9, 20, 14, 3, OUTLINE);
  P(11, 21, 10, 1, STEEL_DK);
  return c;
}

// --------------------------------------------------- worn model texture
// 64x64 sheet, painted so the auto-UV cube faces read as ribbed tech panels.
function armorTexture() {
  const c = new Canvas(64, 64);
  c.vgrad(0, 0, 64, 64, [96, 104, 118, 255], [38, 42, 52, 255]);
  // ribbing every 4px
  for (let y = 0; y < 64; y += 4) {
    for (let x = 0; x < 64; x++) c.set(x, y, STEEL_LO);
    for (let x = 0; x < 64; x++) c.set(x, y + 1, STEEL_HI);
  }
  // panel seams every 16px
  for (let x = 0; x < 64; x += 16) for (let y = 0; y < 64; y++) c.set(x, y, OUTLINE);
  // glowing reactor strips
  for (let x = 24; x < 40; x++) {
    c.set(x, 18, CYAN);
    c.set(x, 19, CYAN_DK);
    c.set(x, 46, CYAN);
    c.set(x, 47, CYAN_DK);
  }
  // exhaust heat near the bottom faces
  for (let x = 0; x < 64; x++) {
    const heat = Math.abs(((x % 16) - 8) / 8);
    if (heat < 0.75) {
      c.set(x, 60, ORANGE);
      c.set(x, 61, EMBER);
    }
    if (heat < 0.35) c.set(x, 59, ORANGE_HI);
  }
  // rivets
  for (let y = 6; y < 64; y += 12) for (let x = 6; x < 64; x += 12) c.set(x, y, [220, 230, 240, 255]);
  return c;
}

// ------------------------------------------------------------- particles
function flameSprite(size = 16) {
  const c = new Canvas(size, size);
  const mid = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot((x - mid) / mid, (y - mid) / mid);
      if (d > 1) continue;
      const t = 1 - d;
      const r = Math.min(255, Math.round(120 + 160 * t));
      const g = Math.min(255, Math.round(60 + 220 * t * t));
      const b = Math.round(40 + 200 * Math.max(0, t - 0.55) * 2);
      const a = Math.round(255 * Math.min(1, t * 3.2));
      c.set(x, y, [r, g, b, a]);
    }
  }
  return c;
}

// -------------------------------------------------------------- pack icons
function packIcon(bp) {
  const size = 128;
  const c = new Canvas(size, size);
  const accent = bp ? [86, 236, 255] : [255, 158, 48];
  c.vgrad(0, 0, size, size, [22, 26, 36, 255], [8, 10, 14, 255]);
  // glow behind the icon
  for (let r = 56; r > 0; r -= 2) {
    const a = Math.round(52 * (1 - r / 56));
    c.ellipse(64, 70, r, r, [accent[0], accent[1], accent[2], a]);
  }
  // scaled-up item icon
  const icon = itemIcon(128);
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const p = icon.get(x, y);
      if (p[3] > 200) c.set(x, y, p);
    }
  }
  // label bar
  c.rect(0, 108, 128, 20, [0, 0, 0, 190]);
  c.rect(0, 108, 128, 2, accent);
  return c;
}

savePNG(`${RP}/textures/items/jetpack.png`, itemIcon(32));
savePNG(`${RP}/textures/items/jetpack_big.png`, itemIcon(64));
savePNG(`${RP}/textures/models/armor/jetpack.png`, armorTexture());
savePNG(`${RP}/textures/particle/jetpack_flame.png`, flameSprite(16));
savePNG(`${BP}/pack_icon.png`, packIcon(true));
savePNG(`${RP}/pack_icon.png`, packIcon(false));
