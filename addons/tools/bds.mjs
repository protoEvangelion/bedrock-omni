#!/usr/bin/env node
// Installs the packs into a Bedrock Dedicated Server (BDS) folder and wires them
// into a world, because a server has no GUI to toggle packs in.
//
//   node tools/bds.mjs --server /path/to/bedrock-server [--world Bedrock level]
//
// What it does:
//   1. copies <addon>/bp -> <server>/behavior_packs/<label>
//   2. copies <addon>/rp -> <server>/resource_packs/<label>
//   3. writes worlds/<world>/world_behavior_packs.json + world_resource_packs.json
//   4. sets texturepack-required=true in server.properties so clients download
//      the resource pack (otherwise the jetpack is invisible for guests)
import fs from "node:fs";
import path from "node:path";
import { addonDirs, readAddon } from "./addons.mjs";

const args = process.argv.slice(2);
const argValue = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

const server = argValue("--server");
if (!server || !fs.existsSync(server)) {
  console.error("usage: node tools/bds.mjs --server <bedrock-server folder> [--world <world folder name>]");
  process.exit(1);
}

const worldsDir = path.join(server, "worlds");
if (!fs.existsSync(worldsDir)) {
  console.error(`${worldsDir} not found - is that really a bedrock-server folder?`);
  process.exit(1);
}

const worlds = fs.readdirSync(worldsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
if (!worlds.length) {
  console.error("No worlds inside the server yet. Start the server once, then re-run.");
  process.exit(1);
}

const world = argValue("--world") ?? worlds[0];
if (!worlds.includes(world)) {
  console.error(`world "${world}" not found. available: ${worlds.join(", ")}`);
  process.exit(1);
}

const entries = { behavior: [], resource: [] };

for (const name of addonDirs()) {
  const { meta } = readAddon(name);
  const targets = [
    ["behavior", meta.packs.bp.folder, meta.packs.bp.label],
    ["resource", meta.packs.rp.folder, meta.packs.rp.label],
  ];
  for (const [kind, folder, label] of targets) {
    const dest = path.join(server, `${kind}_packs`, label);
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(dest, { recursive: true });
    fs.cpSync(path.join(name, folder), dest, { recursive: true });
    const manifest = JSON.parse(fs.readFileSync(path.join(dest, "manifest.json"), "utf8"));
    entries[kind].push({ pack_id: manifest.header.uuid, version: manifest.header.version });
    console.log(`copied ${name}/${folder} -> ${path.relative(server, dest)}`);
  }
}

for (const [kind, file] of [
  ["behavior", "world_behavior_packs.json"],
  ["resource", "world_resource_packs.json"],
]) {
  const target = path.join(worldsDir, world, file);
  fs.writeFileSync(target, JSON.stringify(entries[kind], null, 2) + "\n");
  console.log(`wrote worlds/${world}/${file}`);
}

// texturepack-required=true is what makes clients (Xbox included) download the RP.
const props = path.join(server, "server.properties");
if (fs.existsSync(props)) {
  const lines = fs.readFileSync(props, "utf8").split(/\r?\n/);
  const idx = lines.findIndex((l) => l.startsWith("texturepack-required="));
  if (idx >= 0) lines[idx] = "texturepack-required=true";
  else lines.push("texturepack-required=true");
  fs.writeFileSync(props, lines.join("\n"));
  console.log("server.properties: texturepack-required=true");
}

console.log(`
Next:
  1. Restart the server (packs are read at world load).
  2. Join, op yourself in the console, then: /give @s jetpack:jetpack
  3. Set remote.force = "always" in jetpack/bp/scripts/config.js and copy it again -
     on a dedicated server every player is a remote client, so effect flight is required.
`);
