#!/usr/bin/env node
// Static validation for an addon: JSON syntax, manifest graph, cross-references
// between BP/RP, script imports and asset files. Runs before every build.
import fs from "node:fs";
import path from "node:path";

import { addonDirs } from "./addons.mjs";

const ROOT = process.cwd();
const problems = [];
const notes = [];

function fail(msg) {
  problems.push(msg);
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    fail(`invalid JSON: ${rel(file)} -> ${e.message}`);
    return undefined;
  }
}

const rel = (p) => path.relative(process.cwd(), p).split(path.sep).join("/");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const addons = addonDirs();

for (const addon of addons) {
  const addonDir = path.join(ROOT, addon);
  const meta = readJson(path.join(addonDir, "addon.json"));
  if (!meta) continue;

  const bpDir = path.join(addonDir, meta.packs.bp.folder);
  const rpDir = path.join(addonDir, meta.packs.rp.folder);
  const bpManifestPath = path.join(bpDir, "manifest.json");
  const rpManifestPath = path.join(rpDir, "manifest.json");
  const bpManifest = readJson(bpManifestPath);
  const rpManifest = readJson(rpManifestPath);
  if (!bpManifest || !rpManifest) continue;

  // --- manifest graph ------------------------------------------------------
  const uuids = new Set();
  for (const [label, manifest] of [
    ["BP", bpManifest],
    ["RP", rpManifest],
  ]) {
    if (manifest.format_version !== 2) fail(`${addon}/${label}: format_version must be 2`);
    const header = manifest.header;
    if (!header?.name) fail(`${addon}/${label}: header.name missing`);
    if (!UUID_RE.test(header?.uuid ?? "")) fail(`${addon}/${label}: header.uuid invalid (${header?.uuid})`);
    if (uuids.has(header?.uuid)) fail(`${addon}/${label}: duplicate uuid ${header?.uuid}`);
    uuids.add(header?.uuid);
    if (!Array.isArray(header?.min_engine_version)) fail(`${addon}/${label}: min_engine_version missing`);
    for (const mod of manifest.modules ?? []) {
      if (!UUID_RE.test(mod.uuid ?? "")) fail(`${addon}/${label}: module uuid invalid (${mod.type})`);
      if (uuids.has(mod.uuid)) fail(`${addon}/${label}: duplicate uuid ${mod.uuid}`);
      uuids.add(mod.uuid);
    }
    if (!manifest.modules?.length) fail(`${addon}/${label}: no modules`);
  }

  const scriptModule = bpManifest.modules.find((m) => m.type === "script");
  if (!scriptModule) fail(`${addon}/BP: missing script module`);
  else {
    const entry = path.join(bpDir, scriptModule.entry ?? "");
    if (!fs.existsSync(entry)) fail(`${addon}/BP: script entry not found: ${scriptModule.entry}`);
    if (scriptModule.language !== "javascript") fail(`${addon}/BP: script language must be javascript`);
  }

  const scriptDep = (bpManifest.dependencies ?? []).find((d) => d.module_name === "@minecraft/server");
  if (!scriptDep) fail(`${addon}/BP: missing @minecraft/server dependency`);
  else {
    const installed = JSON.parse(fs.readFileSync("node_modules/@minecraft/server/package.json", "utf8")).version;
    notes.push(`${addon}: @minecraft/server ${scriptDep.version} (types installed: ${installed})`);
  }
  const rpDep = (bpManifest.dependencies ?? []).find((d) => d.uuid === rpManifest.header.uuid);
  if (!rpDep) fail(`${addon}/BP: dependencies must include the RP header uuid`);

  // --- script imports resolve ---------------------------------------------
  const scriptDir = path.join(bpDir, "scripts");
  if (fs.existsSync(scriptDir)) {
    for (const file of walk(scriptDir).filter((f) => f.endsWith(".js"))) {
      const src = fs.readFileSync(file, "utf8");
      for (const m of src.matchAll(/from\s+["'](\.[^"']+)["']/g)) {
        const target = path.resolve(path.dirname(file), m[1]);
        if (!fs.existsSync(target)) fail(`${rel(file)}: import not found -> ${m[1]}`);
      }
      for (const m of src.matchAll(/from\s+["'](@minecraft\/[^"']+)["']/g)) {
        if (m[1] !== "@minecraft/server") notes.push(`${rel(file)}: extra module ${m[1]}`);
      }
    }
  }

  // --- items <-> attachables <-> textures ---------------------------------
  const itemsDir = path.join(bpDir, "items");
  const itemIds = new Map();
  if (fs.existsSync(itemsDir)) {
    for (const file of walk(itemsDir).filter((f) => f.endsWith(".json"))) {
      const json = readJson(file);
      const item = json?.["minecraft:item"];
      if (!item) {
        fail(`${rel(file)}: missing minecraft:item root`);
        continue;
      }
      const id = item.description?.identifier;
      if (!id) fail(`${rel(file)}: description.identifier missing`);
      else {
        if (itemIds.has(id)) fail(`${rel(file)}: duplicate item id ${id}`);
        itemIds.set(id, file);
      }
      if (!item.components?.["minecraft:icon"]) fail(`${rel(file)}: minecraft:icon missing`);
    }
  }

  const itemTexturePath = path.join(rpDir, "textures/item_texture.json");
  const itemTextures = fs.existsSync(itemTexturePath) ? readJson(itemTexturePath) : undefined;

  const attachDir = path.join(rpDir, "attachables");
  const attachables = new Map();
  if (fs.existsSync(attachDir)) {
    for (const file of walk(attachDir).filter((f) => f.endsWith(".json"))) {
      const json = readJson(file);
      const desc = json?.["minecraft:attachable"]?.description;
      if (!desc) {
        fail(`${rel(file)}: missing minecraft:attachable.description`);
        continue;
      }
      attachables.set(desc.identifier, desc);

      for (const texKey of Object.keys(desc.textures ?? {})) {
        const texPath = desc.textures[texKey];
        if (texKey === "enchanted") continue;
        if (!fs.existsSync(path.join(rpDir, texPath + ".png"))) {
          fail(`${rel(file)}: texture missing on disk -> ${texPath}.png`);
        }
      }
      for (const geoId of Object.values(desc.geometry ?? {})) {
        const found = walk(path.join(rpDir, "models")).some((f) => {
          if (!f.endsWith(".json")) return false;
          const g = JSON.parse(fs.readFileSync(f, "utf8"));
          return (g["minecraft:geometry"] ?? []).some((entry) => entry.description?.identifier === geoId);
        });
        if (!found) fail(`${rel(file)}: geometry not found -> ${geoId}`);
      }
    }
  }

  for (const [id, file] of itemIds) {
    if (!attachables.has(id)) fail(`${rel(file)}: no attachable for ${id} (it would be invisible when worn)`);
    const icon = readJson(file)?.["minecraft:item"]?.components?.["minecraft:icon"];
    const iconName = typeof icon === "string" ? icon : icon?.textures?.default;
    if (itemTextures && iconName) {
      const entry = itemTextures.texture_data?.[iconName];
      if (!entry) fail(`${rel(file)}: icon "${iconName}" missing from item_texture.json`);
      else if (!fs.existsSync(path.join(rpDir, entry.textures + ".png"))) {
        fail(`${rel(file)}: icon texture missing -> ${entry.textures}.png`);
      }
    }
  }

  // --- particle identifiers used by scripts exist -------------------------
  const particleIds = new Set();
  const particleDir = path.join(rpDir, "particles");
  if (fs.existsSync(particleDir)) {
    for (const file of walk(particleDir).filter((f) => f.endsWith(".json"))) {
      const json = readJson(file);
      const id = json?.particle_effect?.description?.identifier;
      if (!id) fail(`${rel(file)}: missing description.identifier`);
      else particleIds.add(id);
      const tex = json?.particle_effect?.description?.basic_render_parameters?.texture;
      if (tex && !fs.existsSync(path.join(rpDir, tex + ".png"))) {
        fail(`${rel(file)}: particle texture missing -> ${tex}.png`);
      }
    }
  }
  const configPath = path.join(bpDir, "scripts/config.js");
  if (fs.existsSync(configPath)) {
    // Any "namespace:thing" string in the config must resolve to a real item or particle.
    for (const m of fs.readFileSync(configPath, "utf8").matchAll(/"([a-z0-9_]+:[a-z0-9_]+)"/g)) {
      if (!itemIds.has(m[1]) && !particleIds.has(m[1])) {
        fail(`scripts/config.js: "${m[1]}" is neither an item nor a particle identifier`);
      }
    }
  }

  // --- lang entries --------------------------------------------------------
  for (const [label, dir] of [
    ["BP", bpDir],
    ["RP", rpDir],
  ]) {
    const lang = path.join(dir, "texts/en_US.lang");
    if (!fs.existsSync(lang)) fail(`${addon}/${label}: texts/en_US.lang missing`);
    if (!fs.existsSync(path.join(dir, "texts/languages.json"))) {
      fail(`${addon}/${label}: texts/languages.json missing`);
    }
  }

  // --- pack icons ---------------------------------------------------------
  for (const [label, dir] of [
    ["BP", bpDir],
    ["RP", rpDir],
  ]) {
    if (!fs.existsSync(path.join(dir, "pack_icon.png"))) fail(`${addon}/${label}: pack_icon.png missing`);
  }

  notes.push(`${addon}: ${itemIds.size} item(s), ${attachables.size} attachable(s), ${particleIds.size} particle(s)`);
}

console.log("--- validation ---");
for (const n of notes) console.log("note:", n);
if (problems.length) {
  for (const p of problems) console.error("FAIL:", p);
  console.error(`\n${problems.length} problem(s) found.`);
  process.exit(1);
}
console.log("OK: all manifests, references and assets line up.");
