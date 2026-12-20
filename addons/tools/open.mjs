#!/usr/bin/env node
// Opens the active Minecraft profile's development pack folder in Explorer /
// Finder so you can see where packs actually live.
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";

function windowsUsers() {
  if (process.platform === "win32") return [process.env.USERPROFILE ?? ""].filter(Boolean);
  const base = "/mnt/c/Users";
  return fs.existsSync(base)
    ? fs.readdirSync(base).map((u) => path.join(base, u)).filter((p) => fs.existsSync(path.join(p, "AppData")))
    : [];
}

function activeMojang() {
  const found = [];
  for (const user of windowsUsers()) {
    const usersDir = path.join(user, "AppData/Roaming/Minecraft Bedrock/Users");
    if (!fs.existsSync(usersDir)) continue;
    for (const profile of fs.readdirSync(usersDir)) {
      if (profile === "Shared") continue;
      const dir = path.join(usersDir, profile, "games/com.mojang");
      const options = path.join(dir, "minecraftpe/options.txt");
      if (fs.existsSync(options)) found.push({ dir, stamp: fs.statSync(options).mtimeMs });
    }
    const shared = path.join(usersDir, "Shared/games/com.mojang");
    if (fs.existsSync(shared) && !found.length) found.push({ dir: shared, stamp: 0 });
  }
  return found.sort((a, b) => b.stamp - a.stamp)[0]?.dir;
}

const mojang = activeMojang();
if (!mojang) {
  console.error("No Minecraft com.mojang folder found.");
  process.exit(1);
}

const target = path.join(mojang, "development_behavior_packs");
console.log(`active profile: ${mojang}`);
console.log(`opening: ${target}`);

if (process.platform === "win32") {
  execFile("explorer.exe", [target]);
} else if (process.platform === "darwin") {
  execFile("open", [target]);
} else {
  // WSL: hand the path to Windows Explorer
  const winPath = target.replace(/^\/mnt\/([a-z])\//, (_m, drive) => `${drive.toUpperCase()}:\\`).replace(/\//g, "\\");
  execFile("powershell.exe", ["-NoProfile", "-Command", `Start-Process explorer.exe -ArgumentList '${winPath}'`]);
  console.log(`windows path: ${winPath}`);
}
