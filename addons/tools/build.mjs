#!/usr/bin/env node
// Packages each addon into a double-clickable .mcaddon that sits in the addon's
// own root folder:
//
//   dev/addons/jetpack/AAA-Jetpack.mcaddon   <- double click this
//   dev/addons/jetpack/bp/...
//   dev/addons/jetpack/rp/...
import fs from "node:fs";
import path from "node:path";
import { addonDirs, packageName, readAddon } from "./addons.mjs";
import { createZip } from "./zip.mjs";

function walk(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, base));
    else out.push({ name: path.relative(base, full).split(path.sep).join("/"), data: fs.readFileSync(full) });
  }
  return out;
}

const names = addonDirs();
if (!names.length) {
  console.error("No addon folders found (a folder needs an addon.json).");
  process.exit(1);
}

for (const name of names) {
  const { dir, meta } = readAddon(name);
  const packs = [];

  for (const key of ["bp", "rp"]) {
    const pack = meta.packs[key];
    const packDir = path.join(dir, pack.folder);
    if (!fs.existsSync(packDir)) throw new Error(`${packDir} is missing`);
    packs.push({ label: pack.label, files: walk(packDir) });
  }

  // Each pack gets its own top-level folder inside the .mcaddon.
  const zip = createZip(
    packs.flatMap((pack) => pack.files.map((f) => ({ name: `${pack.label}/${f.name}`, data: f.data }))),
  );

  const outFile = path.join(dir, packageName(meta));
  fs.writeFileSync(outFile, zip);
  const fileCount = packs.reduce((n, p) => n + p.files.length, 0);
  console.log(
    `${meta.name} v${meta.version} -> ${path.relative(process.cwd(), outFile)} (${(zip.length / 1024).toFixed(1)} KB, ${fileCount} files)`,
  );
}
