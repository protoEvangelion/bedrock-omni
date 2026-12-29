// Regenerate utils/bp/scripts/icons.js: item id -> vanilla texture path.
//
//   node tools/gen-icons.mjs <cacheDir with item_texture.json + terrain_texture.json>
//
// Bedrock forms take a texture *path*, not an item id, and vanilla file names
// differ from item ids (golden_axe -> gold_axe, oak_planks -> planks_oak), so
// this builds the lookup table once from the vanilla texture indexes. Items
// whose inventory image is a rendered 3D block model (stairs, slabs, fences,
// spawn eggs, banners...) have no flat PNG; they fall back to the texture of
// their base block (e.g. acacia_stairs -> planks_acacia).
import fs from "node:fs";
import path from "node:path";

const cacheDir = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (!cacheDir) {
  console.error("usage: node tools/gen-icons.mjs <dir containing item_texture.json and terrain_texture.json>");
  process.exit(1);
}
const OUT = path.resolve(import.meta.dirname, "..", "utils", "bp", "scripts", "icons.js");
const CATALOG_FILE = path.resolve(import.meta.dirname, "..", "utils", "bp", "scripts", "catalog.js");

const readJsonLoose = (file) =>
  JSON.parse(fs.readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, ""));

const itemTex = readJsonLoose(path.join(cacheDir, "item_texture.json")).texture_data ?? {};
const terrainTex = readJsonLoose(path.join(cacheDir, "terrain_texture.json")).texture_data ?? {};

const firstPath = (v) => {
  let t = Array.isArray(v) ? v[0] : v;
  if (t && typeof t === "object") t = Array.isArray(t.textures) ? t.textures[0] : t.textures;
  return typeof t === "string" ? t : null;
};

const itemByKey = new Map();
for (const [k, v] of Object.entries(itemTex)) {
  const p = firstPath(v);
  if (p) itemByKey.set(k, p);
}
const terrainByKey = new Map();
for (const [k, v] of Object.entries(terrainTex)) {
  const p = firstPath(v);
  if (p) terrainByKey.set(k, p);
}

// every flat path vanilla ships, indexed by file basename
const byBase = new Map();
const addBase = (p) => {
  if (!p) return;
  const base = p.replace(/^textures\/(items|blocks)\//, "").replace(/\.png$/, "");
  if (!byBase.has(base)) byBase.set(base, p);
};
for (const p of itemByKey.values()) addBase(p);
for (const p of terrainByKey.values()) addBase(p);

// The vanilla indexes leave gaps (bone_meal, bow_standby, wool_colored_black...);
// the community icon reference lists verified vanilla paths, harvested here.
// Every flat PNG the vanilla pack actually ships (resource_pack/textures/items|blocks),
// which is the real universe of usable form icons.
const filesTxt = path.join(cacheDir, "tex_files.txt");
if (fs.existsSync(filesTxt)) {
  for (const line of fs.readFileSync(filesTxt, "utf8").split("\n")) {
    const p = line.trim().replace(/^resource_pack\//, "").replace(/\.png$/, "");
    if (p.startsWith("textures/items/") || p.startsWith("textures/blocks/")) addBase(p);
  }
}

const refFile = path.join(cacheDir, "icon_ref.md");
if (fs.existsSync(refFile)) {
  const md = fs.readFileSync(refFile, "utf8");
  for (const m of md.matchAll(/`(textures\/(?:items|blocks)\/[a-z0-9_]+)`/g)) addBase(m[1]);
}

const SHAPES = [
  "_stairs",
  "_slab",
  "_fence_gate",
  "_fence",
  "_wall",
  "_button",
  "_pressure_plate",
  "_hanging_sign",
  "_sign",
  "_trapdoor",
  "_door",
  "_chest_boat",
  "_chest_raft",
  "_boat",
  "_raft",
  "_carpet",
  "_mosaic",
];

const COLOURS = [
  "white",
  "orange",
  "magenta",
  "light_blue",
  "yellow",
  "lime",
  "pink",
  "gray",
  "silver",
  "light_gray",
  "cyan",
  "purple",
  "blue",
  "brown",
  "green",
  "red",
  "black",
];

const tokens = (s) => s.split("_");

// last resort: an unclaimed id whose own words all appear in a texture name
// (black_wool -> wool_colored_black, bone_meal -> bone_meal, bow -> bow_standby)
const SPECIAL = {
  cooked_cod: "fish_cooked",
  cooked_salmon: "fish_salmon_cooked",
  brick_block: "brick",
  carved_pumpkin: "pumpkin_face_on",
  lit_pumpkin: "pumpkin_face_on",
  cocoa_beans: "cocoa_stage_2",
  dark_oak_leaves: "leaves_big_oak",
  nether_brick: "nether_brick",
  // vanilla ids that do not match their texture keys at all
  slime_ball: "slimeball",
  totem_of_undying: "totem",
  fire_charge: "fireball",
  firework_rocket: "fireworks",
  firework_star: "fireworks_charge",
  glass_bottle: "potion_bottle_empty",
  glow_ink_sac: "dye_powder_cyan",
  ink_sac: "dye_powder_black",
  lapis_lazuli: "dye_powder_blue",
  light_gray_dye: "dye_powder_silver",
  glistering_melon_slice: "melon_speckled",
  melon_slice: "melon",
  melon_block: "melon",
  sugar_cane: "reeds",
  snow_layer: "snow",
  honey_block: "honey_side",
  small_dripleaf_block: "small_dripleaf",
  stonecutter_block: "stonecutter_side",
  crimson_hyphae: "crimson_log_side",
  warped_hyphae: "warped_log_side",
  stripped_crimson_hyphae: "stripped_crimson_stem_side",
  stripped_warped_hyphae: "stripped_warped_stem_side",
  magma_block: "magma",
  cherry_wood: "cherry_log_side",
  stripped_cherry_wood: "stripped_cherry_log_side",
  mangrove_wood: "mangrove_log_side",
  stripped_mangrove_wood: "stripped_mangrove_log_side",
  pale_oak_wood: "pale_oak_log_side",
  stripped_pale_oak_wood: "stripped_pale_oak_log_side",
  enchanted_golden_apple: "apple_golden",
  tropical_fish: "fish_clownfish_raw",
  turtle_scute: "turtle_shell_piece",
  heavy_weighted_pressure_plate: "heavy_core",
  creeper_head: "skull_creeper",
  dragon_head: "skull_dragon",
  player_head: "skull_steve",
  skeleton_skull: "skull_skeleton",
  wither_skeleton_skull: "skull_wither",
  zombie_head: "skull_zombie",
  piglin_head: "skull_piglin",
  tripwire_hook: "tripwire_hook",
  wooden_button: "planks_oak",
  wooden_pressure_plate: "planks_oak",
  normal_stone_stairs: "stone",
  end_portal_frame: "endframe_side",
  copper_golem_statue: "copper_block",
  exposed_copper_golem_statue: "exposed_copper",
  weathered_copper_golem_statue: "weathered_copper",
  oxidized_copper_golem_statue: "oxidized_copper",
  waxed_copper_golem_statue: "copper_block",
  waxed_exposed_copper_golem_statue: "exposed_copper",
  waxed_weathered_copper_golem_statue: "weathered_copper",
  waxed_oxidized_copper_golem_statue: "oxidized_copper",
};

/** Strip a decorating prefix the texture names never carry. */
const STRIP_PREFIX = ["waxed_", "hard_", "infested_", "stripped_"];

function tokenMatch(short) {
  const want = tokens(short).filter((t) => t.length > 1 && !/^[0-9]+$/.test(t));
  if (!want.length) return null;
  let best = null;
  for (const [base, p] of byBase) {
    const have = new Set(tokens(base));
    if (!want.every((t) => have.has(t))) continue;
    const extra = tokens(base).length - want.length;
    const rank = extra * 2 + (p.startsWith("textures/items/") ? 0 : 1) + (/pulling|potion|overlay|stage/.test(base) ? 4 : 0);
    if (!best || rank < best.rank) best = { rank, path: p };
  }
  return best ? best.path : null;
}

const aliases = (short) => {
  const out = [short];
  const swapPrefix = [
    [/^golden_/, "gold_"],
    [/^wooden_/, "wood_"],
    [/^chainmail_/, "chain_"],
  ];
  for (const [re, to] of swapPrefix) if (re.test(short)) out.push(short.replace(re, to));
  // colour/wood name at the front often sits at the back in texture names
  // (oak_planks -> planks_oak)
  const parts = short.split("_");
  if (parts.length >= 2) out.push([...parts.slice(1), parts[0]].join("_"));
  return out;
};

const STEPS = ["item key", "terrain key", "item path", "terrain path", "alias path", "shape stem", "token match"];

function lookup(short, depth = 0) {
  if (SPECIAL[short]) {
    const sp = itemByKey.get(SPECIAL[short]) ?? terrainByKey.get(SPECIAL[short]) ?? byBase.get(SPECIAL[short]);
    if (sp) return { path: sp, step: 4 };
  }
  if (short.endsWith("_leaves")) {
    const stem = short.slice(0, -"_leaves".length);
    const lv = byBase.get(`${stem}_leaves`) ?? byBase.get(`leaves_${stem}`);
    if (lv) return { path: lv, step: 5 };
  }
  if (itemByKey.has(short)) return { path: itemByKey.get(short), step: 0 };
  if (terrainByKey.has(short)) return { path: terrainByKey.get(short), step: 1 };
  if (byBase.has(short)) {
    const p = byBase.get(short);
    return { path: p, step: p.startsWith("textures/items/") ? 2 : 3 };
  }
  for (const a of aliases(short).slice(1)) {
    if (itemByKey.has(a)) return { path: itemByKey.get(a), step: 2 };
    if (terrainByKey.has(a)) return { path: terrainByKey.get(a), step: 3 };
    if (byBase.has(a)) return { path: byBase.get(a), step: 4 };
  }
  if (depth === 0) {
    // waxed_copper_bars -> copper_bars, hard_stained_glass -> stained_glass,
    // infested_deepslate -> deepslate, music_disc_cat -> record_cat
    for (const pre of STRIP_PREFIX) {
      if (short.startsWith(pre)) {
        const hit = lookup(short.slice(pre.length), 1);
        if (hit && hit.path) return { path: hit.path, step: 4 };
      }
    }
    if (short.startsWith("music_disc_")) {
      const hit = lookup(`record_${short.slice("music_disc_".length)}`, 1);
      if (hit && hit.path) return { path: hit.path, step: 4 };
    }
    // block texture sets are split into faces (barrel_side/_top/_bottom)
    for (const side of ["_side", "_top", "_front", "_bottom", "_raw", "_cooked", "_planks", "_block"]) {
      const k = `${short}${side}`;
      const p = itemByKey.get(k) ?? terrainByKey.get(k) ?? byBase.get(k);
      if (p) return { path: p, step: 5 };
    }
    for (const sh of SHAPES) {
      if (!short.endsWith(sh)) continue;
      const stem = short.slice(0, -sh.length);
      const hit = lookup(stem, 1) ?? lookup(`${stem}s`, 1) ?? lookup(`${stem}_planks`, 1);
      if (hit) return { path: hit.path, step: 5 };
    }
    // spawn eggs are one texture per mob; the generic egg icon is close enough
    if (short.endsWith("_spawn_egg")) {
      const p = itemByKey.get("egg");
      if (p) return { path: p, step: 5 };
    }
  }
  const fuzzy = tokenMatch(short);
  if (fuzzy) return { path: fuzzy, step: 6 };
  return null;
}

const catalogSrc = fs.readFileSync(CATALOG_FILE, "utf8");
const ids = catalogSrc
  .split("const RAW = `")[1]
  .split("`")[0]
  .split("\n")
  .map((s) => s.trim())
  .filter(Boolean);

const counts = STEPS.map(() => 0);
const missing = [];
const lines = [];
for (const short of ids) {
  const hit = lookup(short);
  if (!hit) {
    missing.push(short);
    continue;
  }
  counts[hit.step]++;
  lines.push(`${short}=${hit.path}`);
}
lines.sort();

const out = `// Generated item icon map (Bedrock 1.26.30 vanilla textures). Do not edit by hand.
// Source: Mojang/bedrock-samples item_texture.json + terrain_texture.json;
// regenerate with tools/gen-icons.mjs. Only a lookup table - every texture
// already ships with the game; ids with no flat texture (3D block models such
// as stairs or spawn eggs) resolve to their base block's texture or the
// fallback in iconFor().
const RAW = \`${lines.join("\n")}\`;

const MAP = new Map();
for (const line of RAW.split("\\n")) {
  const at = line.indexOf("=");
  if (at > 0) MAP.set(line.slice(0, at), line.slice(at + 1));
}

/** Path for an item id, or the pack's own fallback icon. */
export function iconFor(typeId) {
  const short = String(typeId).replace(/^minecraft:/, "");
  return MAP.get(short) ?? FALLBACK;
}

/** Paths that exist in the vanilla texture index (for tests + diagnostics). */
export const ICON_COUNT = MAP.size;
export const FALLBACK = "textures/ui/bp_unknown_item.png";
`;
fs.writeFileSync(OUT, out);
console.log(`icons.js: ${lines.length}/${ids.length} ids mapped, ${out.length} bytes`);
STEPS.forEach((s, i) => console.log(`  ${String(counts[i]).padStart(4)}  ${s}`));
console.log(`  ${String(missing.length).padStart(4)}  fallback`);
console.log("fallback ids sample:", missing.slice(0, 20).join(", "));
