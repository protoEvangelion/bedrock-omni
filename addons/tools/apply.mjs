#!/usr/bin/env node
// Installs the addon packs into the com.mojang folder Minecraft actually reads.
//
// Detection: Minecraft (Windows/GDK build) keeps a per-profile root at
//   <Roaming>/Minecraft Bedrock/Users/<profile id>/games/com.mojang
// The profile that was used last has the newest minecraftpe/options.txt, so we
// rank every candidate by that timestamp and install into the newest one.
//
// Usage:
//   node tools/apply.mjs                 install into the active profile only
//   node tools/apply.mjs --all           install into every profile found
//   node tools/apply.mjs --mojang <dir>  install into an explicit com.mojang
//   node tools/apply.mjs --pack <id>     only one addon
import fs from "node:fs";
import path from "node:path";
import { addonDirs, readAddon } from "./addons.mjs";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const argValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const isEducation = (p) => /education/i.test(p);

function windowsUsers() {
  if (process.platform === "win32") return [process.env.USERPROFILE ?? ""].filter(Boolean);
  const base = "/mnt/c/Users";
  if (!fs.existsSync(base)) return [];
  return fs
    .readdirSync(base)
    .map((u) => path.join(base, u))
    .filter((p) => fs.existsSync(path.join(p, "AppData")));
}

function candidates() {
  const out = [];
  const add = (dir) => {
    if (!dir || !fs.existsSync(dir) || isEducation(dir)) return;
    const options = path.join(dir, "minecraftpe/options.txt");
    const stamp = fs.existsSync(options) ? fs.statSync(options).mtimeMs : 0;
    out.push({ dir, stamp });
  };

  for (const user of windowsUsers()) {
    const bedrock = path.join(user, "AppData/Roaming/Minecraft Bedrock");
    const users = path.join(bedrock, "Users");
    if (fs.existsSync(users)) {
      for (const profile of fs.readdirSync(users)) {
        if (profile === "Shared") continue;
        add(path.join(users, profile, "games/com.mojang"));
      }
      add(path.join(users, "Shared", "games/com.mojang"));
    }
    add(path.join(bedrock, "games/com.mojang")); // legacy root
    const packages = path.join(user, "AppData/Local/Packages");
    if (fs.existsSync(packages)) {
      for (const pkg of fs.readdirSync(packages)) {
        if (!/^Microsoft\.Minecraft(UWP|WindowsBeta)/i.test(pkg)) continue;
        add(path.join(packages, pkg, "LocalState/games/com.mojang"));
      }
    }
  }

  return out.sort((a, b) => b.stamp - a.stamp);
}

const all = candidates();
const explicit = argValue("--mojang") ?? process.env.MOJANG_PATH;
if (explicit) all.unshift({ dir: explicit, stamp: Number.MAX_SAFE_INTEGER });

if (!all.length) {
  console.error("Could not find any Minecraft com.mojang folder.");
  console.error('Pass one explicitly: node tools/apply.mjs --mojang "<path to com.mojang>"');
  process.exit(1);
}

const targets = flag("--all") ? all : [all[0]];
const skipped = all.slice(flag("--all") ? all.length : 1);

const only = argValue("--pack");
const addons = addonDirs().filter((d) => !only || d === only);

function sync(from, to) {
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(to, { recursive: true });
  fs.cpSync(from, to, { recursive: true });
  return fs.readdirSync(to).length;
}

// Two install styles:
//   installed (default) -> behavior_packs/ + resource_packs/  (what a .mcaddon import
//     produces; always shows up in the world's Add-ons list)
//   dev (--dev)         -> development_*_packs/ (hot reload, but on some 1.26 builds
//     these never surface in the picker, and they make a later .mcaddon import fail
//     with "duplicate pack detected" because the UUIDs are already registered)
const useDev = flag("--dev");
const bpRoot = useDev ? "development_behavior_packs" : "behavior_packs";
const rpRoot = useDev ? "development_resource_packs" : "resource_packs";

for (const { dir } of targets) {
  console.log(`installing into: ${dir}  (${useDev ? "dev" : "installed"} packs)`);
  for (const addon of addons) {
    const { meta } = readAddon(addon);
    const bp = path.join(dir, bpRoot, meta.packs.bp.label);
    const rp = path.join(dir, rpRoot, meta.packs.rp.label);
    const bpCount = sync(path.join(addon, meta.packs.bp.folder), bp);
    const rpCount = sync(path.join(addon, meta.packs.rp.folder), rp);
    // Never leave the other copy behind: duplicate UUIDs break the import UI.
    for (const stale of [
      path.join(dir, useDev ? "behavior_packs" : "development_behavior_packs", meta.packs.bp.label),
      path.join(dir, useDev ? "resource_packs" : "development_resource_packs", meta.packs.rp.label),
    ]) {
      if (fs.existsSync(stale)) {
        fs.rmSync(stale, { recursive: true, force: true });
        console.log(`  removed duplicate copy ${stale}`);
      }
    }
    console.log(`  ${meta.name} v${meta.version}: BP ${bpCount} entries, RP ${rpCount} entries`);
  }
}

if (skipped.length) {
  console.log("\nnot touched (older/inactive profiles, use --all to include them):");
  for (const s of skipped) console.log(`  ${s.dir}  (last used: ${s.stamp ? new Date(s.stamp).toISOString() : "never"})`);
}

console.log(`
Next steps in Minecraft:
  1. Fully quit Minecraft and relaunch it - the pack list is only scanned at startup.
  2. Create/Edit World > Add-ons > Behavior Packs > My Packs > "AAA Jetpack BP".
     Its declared dependency switches "AAA Jetpack RP" on automatically.
  3. In the world: /give @s jetpack:jetpack (needs cheats), then wear it in the chest slot.
`);
