#!/usr/bin/env node
// Watch mode: polls the addon sources and re-installs them whenever they change,
// so you never rebuild by hand.
//
//   npm run watch
//
// Then in game (cheats on) run:  /reload all
//   - /reload      -> re-reads functions + script files only
//   - /reload all  -> rejoins you and reloads behaviour AND resource packs
//                     (use this after touching textures, models, items, recipes)
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { addonDirs, readAddon } from "./addons.mjs";

const POLL_MS = 800;

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (!entry.name.endsWith(".mcaddon")) {
      const stat = fs.statSync(full);
      out.push(`${full}:${stat.size}:${stat.mtimeMs}`);
    }
  }
  return out;
}

function signature(addon) {
  const dirs = [addon.meta.packs.bp.folder, addon.meta.packs.rp.folder].map((f) => path.join(addon.dir, f));
  return dirs.flatMap((d) => walk(d)).sort().join("|");
}

const addons = addonDirs().map((name) => ({ ...readAddon(name), name }));
if (!addons.length) {
  console.error("No addon folders found.");
  process.exit(1);
}

const state = new Map(addons.map((a) => [a.name, signature(a)]));
console.log(`watching ${addons.length} addon(s): ${addons.map((a) => a.name).join(", ")}`);
console.log("edit a file, the packs get reinstalled automatically. in game: /reload all\n");

let busy = false;
let pending = new Set();

function install(names) {
  const args = ["tools/apply.mjs"];
  if (names.size === 1) args.push("--pack", [...names][0]);
  execFile(process.execPath, args, { cwd: process.cwd() }, (err, stdout) => {
    busy = false;
    if (err) {
      console.error("install failed:", err.message);
      return;
    }
    const stamp = new Date().toLocaleTimeString();
    const lines = stdout.split("\n").filter((l) => /entries|installing into/.test(l));
    console.log(`[${stamp}] copied ${[...names].join(", ")}`);
    for (const line of lines) console.log(`   ${line.trim()}`);
    console.log("   -> in game: /reload all");
  });
  pending = new Set();
}

setInterval(() => {
  if (busy) return;
  for (const addon of addons) {
    const next = signature(addon);
    if (next !== state.get(addon.name)) {
      state.set(addon.name, next);
      pending.add(addon.name);
    }
  }
  if (pending.size) {
    busy = true;
    install(new Set(pending));
  }
}, POLL_MS);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    console.log("\nstopped watching");
    process.exit(0);
  });
}
