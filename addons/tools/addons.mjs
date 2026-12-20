// Shared discovery helper: in this workspace, an addon is any top-level folder
// that contains an addon.json.
import fs from "node:fs";
import path from "node:path";

export const WORKSPACE = process.cwd();

export function addonDirs(root = WORKSPACE) {
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => !name.startsWith(".") && name !== "node_modules")
    .filter((name) => fs.existsSync(path.join(root, name, "addon.json")))
    .sort();
}

export function readAddon(name, root = WORKSPACE) {
  const dir = path.join(root, name);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, "addon.json"), "utf8"));
  return { name, dir, meta };
}

// File name of the double-clickable package that sits in the addon root.
export function packageName(meta) {
  const base = meta.file ?? meta.id;
  return `${base}.mcaddon`;
}
