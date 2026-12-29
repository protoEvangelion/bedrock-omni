// Static validation for the AAA Utils pack. Catches the class of bug that broke
// a deploy in-game instead of at build time:
//   - item durability above the 16-bit limit (40000 wrapped and the tool broke
//     after a single use)
//   - an icon key with no entry in item_texture.json, or a missing PNG
//   - an item/block id referenced from config.js IDS with no definition
//   - a recipe producing something that does not exist
//   - bp/rp manifest versions drifting apart
//   - UTF-8 BOMs (Bedrock silently ignores those files)
//
// Run: node tests/lint.mjs        (exit code 1 = something would break in game)
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "..", "utils");
const BP = path.join(ROOT, "bp");
const RP = path.join(ROOT, "rp");

const problems = [];
const notes = [];
const fail = (msg) => problems.push(msg);
const ok = (msg) => notes.push(msg);

function readJson(file) {
  const raw = fs.readFileSync(file);
  if (raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) {
    fail(`${path.relative(ROOT, file)}: has a UTF-8 BOM (Bedrock ignores BOM files)`);
  }
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch (err) {
    fail(`${path.relative(ROOT, file)}: invalid JSON - ${err.message}`);
    return undefined;
  }
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------
const itemDir = path.join(BP, "items");
const itemFiles = fs.existsSync(itemDir) ? fs.readdirSync(itemDir).filter((f) => f.endsWith(".json")) : [];
const itemTexture = readJson(path.join(RP, "textures", "item_texture.json")) ?? { texture_data: {} };
const textureKeys = new Set(Object.keys(itemTexture.texture_data ?? {}));
const itemIds = new Set();

for (const file of itemFiles) {
  const full = path.join(itemDir, file);
  const json = readJson(full);
  const item = json?.["minecraft:item"];
  if (!item) {
    fail(`items/${file}: missing minecraft:item`);
    continue;
  }
  const id = item.description?.identifier;
  if (!id) fail(`items/${file}: missing identifier`);
  else itemIds.add(id);

  const components = item.components ?? {};
  const maxDurability = components["minecraft:durability"]?.max_durability;
  if (typeof maxDurability === "number") {
    // Durability is a 16-bit value: 40000 wraps and the item dies instantly.
    if (maxDurability > 32767) {
      fail(`items/${file}: max_durability ${maxDurability} exceeds 32767 (16-bit field, wraps and breaks instantly)`);
    }
    for (const repair of components["minecraft:repairable"]?.repair_items ?? []) {
      const amount = repair.repair_amount;
      if (typeof amount === "number" && amount > maxDurability) {
        fail(`items/${file}: repair_amount ${amount} is larger than max_durability ${maxDurability}`);
      }
    }
  }

  const icon = components["minecraft:icon"];
  const iconKey = typeof icon === "string" ? icon : icon?.texture;
  if (iconKey) {
    if (!textureKeys.has(iconKey)) {
      fail(`items/${file}: icon "${iconKey}" is not registered in rp/textures/item_texture.json`);
    } else {
      const rel = itemTexture.texture_data[iconKey].textures;
      const png = path.join(RP, `${rel}.png`);
      if (!fs.existsSync(png)) fail(`items/${file}: icon file ${path.relative(ROOT, png)} is missing`);
    }
  }
}
ok(`${itemIds.size} item(s) validated`);

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------
const blockDir = path.join(BP, "blocks");
const blockFiles = fs.existsSync(blockDir) ? fs.readdirSync(blockDir).filter((f) => f.endsWith(".json")) : [];
const terrain = readJson(path.join(RP, "textures", "terrain_texture.json")) ?? { texture_data: {} };
const terrainKeys = new Set(Object.keys(terrain.texture_data ?? {}));
const blockIds = new Set();

for (const file of blockFiles) {
  const json = readJson(path.join(blockDir, file));
  const block = json?.["minecraft:block"];
  if (!block) {
    fail(`blocks/${file}: missing minecraft:block`);
    continue;
  }
  const id = block.description?.identifier;
  if (id) blockIds.add(id);
  for (const instance of Object.values(block.components?.["minecraft:material_instances"] ?? {})) {
    const key = instance?.texture;
    if (!key) continue;
    if (!terrainKeys.has(key)) {
      fail(`blocks/${file}: texture "${key}" is not registered in rp/textures/terrain_texture.json`);
    } else {
      const png = path.join(RP, `${terrain.texture_data[key].textures}.png`);
      if (!fs.existsSync(png)) fail(`blocks/${file}: texture file ${path.relative(ROOT, png)} is missing`);
    }
  }
  if (block.components?.["minecraft:inventory"]) {
    fail(`blocks/${file}: minecraft:inventory is an ENTITY component, a block JSON with it fails to load`);
  }
}
ok(`${blockIds.size} block(s) validated`);

// ---------------------------------------------------------------------------
// Recipes
// ---------------------------------------------------------------------------
const recipeDir = path.join(BP, "recipes");
const recipeFiles = fs.existsSync(recipeDir) ? fs.readdirSync(recipeDir).filter((f) => f.endsWith(".json")) : [];
for (const file of recipeFiles) {
  const json = readJson(path.join(recipeDir, file));
  const recipe = json?.["minecraft:recipe_shaped"] ?? json?.["minecraft:recipe_shapeless"];
  if (!recipe) {
    fail(`recipes/${file}: no shaped/shapeless recipe`);
    continue;
  }
  if (!recipe.unlock) fail(`recipes/${file}: no unlock data (1.20+ recipes need it)`);
  const result = recipe.result?.item ?? (Array.isArray(recipe.result) ? recipe.result[0]?.item : undefined);
  if (result && !itemIds.has(result) && !blockIds.has(result)) {
    fail(`recipes/${file}: result "${result}" has no item/block definition`);
  }
}
ok(`${recipeFiles.length} recipe(s) validated`);

// ---------------------------------------------------------------------------
// config.js IDS vs definitions
// ---------------------------------------------------------------------------
const configSrc = fs.readFileSync(path.join(BP, "scripts", "config.js"), "utf8");
const idBlock = configSrc.match(/export const IDS = \{([\s\S]*?)\};/);
if (!idBlock) {
  fail("config.js: could not find the IDS block");
} else {
  for (const line of idBlock[1].split("\n")) {
    const match = line.match(/^\s*(\w+):\s*"([a-z0-9_]+:[a-z0-9_]+)"/i);
    if (!match) continue;
    const [, key, value] = match;
    if (!value.startsWith("utils:")) continue; // legacy jetpack: ids are migrated, not defined
    if (!itemIds.has(value) && !blockIds.has(value)) {
      fail(`config.js: IDS.${key} = "${value}" has no item/block definition`);
    }
  }

  // Every IDS.<key> a script uses must exist, or the code silently compares
  // against undefined (this is how the machine gun once never fired).
  const declared = new Set();
  for (const line of idBlock[1].split("\n")) {
    const match = line.match(/^\s*(\w+):/);
    if (match) declared.add(match[1]);
  }
  const used = new Set();
  for (const file of walk(path.join(BP, "scripts")).filter((f) => f.endsWith(".js"))) {
    const src = fs.readFileSync(file, "utf8");
    for (const match of src.matchAll(/IDS\.(\w+)/g)) used.add(match[1]);
  }
  for (const key of used) {
    if (!declared.has(key)) fail(`IDS.${key} is used by a script but not declared in config.js`);
  }
  ok("IDS ids cross-checked (declared + used)");
}

// ---------------------------------------------------------------------------
// Manifests
// ---------------------------------------------------------------------------
const bpManifest = readJson(path.join(BP, "manifest.json"));
const rpManifest = readJson(path.join(RP, "manifest.json"));
const bpVersion = (bpManifest?.header?.version ?? []).join(".");
const rpVersion = (rpManifest?.header?.version ?? []).join(".");
if (bpVersion !== rpVersion) {
  fail(`manifests disagree: bp ${bpVersion} vs rp ${rpVersion}`);
}
const addon = readJson(path.join(ROOT, "addon.json"));
if (addon?.version && addon.version !== bpVersion) {
  fail(`addon.json version ${addon.version} != manifest version ${bpVersion}`);
}
const dependency = (bpManifest?.dependencies ?? []).find((d) => d.uuid === rpManifest?.header?.uuid);
if (!dependency) {
  fail("bp manifest does not depend on the rp manifest uuid");
} else if ((dependency.version ?? []).join(".") !== rpVersion) {
  fail(`bp depends on rp ${(dependency.version ?? []).join(".")} but rp is ${rpVersion}`);
}
ok(`manifest versions ${bpVersion}`);

// ---------------------------------------------------------------------------
// Scripts: every file imported from main.js must exist
// ---------------------------------------------------------------------------
const scriptsDir = path.join(BP, "scripts");
const mainSrc = fs.readFileSync(path.join(scriptsDir, "main.js"), "utf8");
for (const match of mainSrc.matchAll(/from "\.\/([\w.-]+)"/g)) {
  const target = path.join(scriptsDir, match[1]);
  if (!fs.existsSync(target)) fail(`main.js imports ./${match[1]} which does not exist`);
}
for (const file of walk(scriptsDir).filter((f) => f.endsWith(".js"))) {
  const src = fs.readFileSync(file, "utf8");
  if (/[^\x00-\x7F]/.test(src) && !/\\u00a7/.test(src) && /§/.test(src)) {
    fail(`${path.relative(ROOT, file)}: contains a literal section sign, keep it as \\u00a7`);
  }
}
ok("script imports resolved");

// ---------------------------------------------------------------------------
// Item catalogue (backpack rules browser + preset fill)
// ---------------------------------------------------------------------------
const { CATALOG } = await import(pathToFileURL(path.join(scriptsDir, "catalog.js")).href);
const { matchPreset } = await import(pathToFileURL(path.join(scriptsDir, "boxdata.js")).href);
if (!Array.isArray(CATALOG) || CATALOG.length < 1000) {
  fail(`catalog.js: expected the full item list, got ${CATALOG?.length ?? 0} ids`);
} else {
  const dupes = CATALOG.filter((id, i) => CATALOG.indexOf(id) !== i);
  if (dupes.length) fail(`catalog.js: duplicate ids ${dupes.slice(0, 5).join(", ")}`);
  const bad = CATALOG.filter((id) => !/^minecraft:[a-z0-9_]+$/.test(id));
  if (bad.length) fail(`catalog.js: malformed ids ${bad.slice(0, 5).join(", ")}`);
  for (const preset of ["wood", "gems", "ores", "food", "misc", "build", "tools", "blocks"]) {
    const n = CATALOG.filter((id) => matchPreset(id, preset)).length;
    if (n === 0) fail(`catalog.js: preset "${preset}" matches nothing in the catalogue`);
    if (n > 270) fail(`catalog.js: preset "${preset}" matches ${n} ids, over the 270 slot limit`);
  }
  ok(`catalogue ${CATALOG.length} ids, every preset fits 270 slots`);
}

// ---------------------------------------------------------------------------
console.log(`lint ${path.relative(process.cwd(), ROOT) || "."}`);
for (const note of notes) console.log(`  ok   ${note}`);
if (problems.length) {
  console.log("");
  for (const problem of problems) console.log(`  FAIL ${problem}`);
  console.log(`\n${problems.length} problem(s) would break the pack in game`);
  process.exit(1);
}
console.log("\nall checks passed");
