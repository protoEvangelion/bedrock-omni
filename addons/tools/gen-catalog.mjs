// Regenerate utils/bp/scripts/catalog.js from the pmmp/BedrockData creative
// item lists (the set of items the creative menu knows).
//
//   node tools/gen-catalog.mjs            (downloads the four creative JSONs)
//   node tools/gen-catalog.mjs <dir>      (uses cached creative-*.json files)
//
// The catalogue is what the backpack rules UI browses and what "Fill from
// preset" materialises; keeping it generated makes Bedrock updates a one-liner.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const BASE = "https://raw.githubusercontent.com/pmmp/BedrockData/master";
const FILES = ["items", "construction", "equipment", "nature"];
const OUT = path.resolve(import.meta.dirname, "..", "utils", "bp", "scripts", "catalog.js");

async function load(name, cacheDir) {
  const file = path.join(cacheDir, `creative-${name}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  const res = await fetch(`${BASE}/creative/${name}.json`);
  if (!res.ok) throw new Error(`GET creative/${name}.json -> ${res.status}`);
  const text = await res.text();
  fs.writeFileSync(file, text);
  return JSON.parse(text);
}

const cacheDir = process.argv[2] ? path.resolve(process.argv[2]) : fs.mkdtempSync(path.join(os.tmpdir(), "bd-creative-"));
const names = new Set();
for (const f of FILES) {
  const groups = await load(f, cacheDir);
  for (const g of groups) {
    for (const it of g.items ?? []) {
      const id = typeof it === "string" ? it : it.name;
      if (id && id.startsWith("minecraft:")) names.add(id.slice("minecraft:".length));
    }
  }
}
const ids = [...names].sort();
const out = `// Generated catalogue of Bedrock 1.26.30 item ids (creative menu items). Do not edit by hand.
// Source: pmmp/BedrockData creative/*.json; regenerate with tools/gen-catalog.mjs.
// Stored prefix-stripped, newline separated, to keep the script small.
const RAW = \`${ids.join("\n")}\`;

/** Every item id the creative menu knows, as minecraft: ids, sorted by id. */
export const CATALOG = RAW.split("\\n").filter(Boolean).map((s) => "minecraft:" + s);
`;
fs.writeFileSync(OUT, out);
console.log(`catalog.js: ${ids.length} ids, ${out.length} bytes`);
