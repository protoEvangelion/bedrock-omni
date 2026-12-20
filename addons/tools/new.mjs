#!/usr/bin/env node
// Scaffolds a new addon folder next to the existing ones.
//
//   npm run new -- myaddon "My Addon"
//
// Creates myaddon/ with fresh UUIDs, a minimal BP+RP pair, a hello-world script
// and a generated pack icon. `npm run build` then drops My-Addon.mcaddon in it.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Canvas, savePNG } from "./png.mjs";

const [id, ...nameParts] = process.argv.slice(2);
if (!id || !/^[a-z0-9_-]+$/.test(id)) {
  console.error('usage: npm run new -- <folder-name> ["Display Name"]');
  process.exit(1);
}

const dir = path.join(process.cwd(), id);
if (fs.existsSync(dir)) {
  console.error(`${dir} already exists`);
  process.exit(1);
}

const displayName = nameParts.join(" ") || id;
const uuid = () => crypto.randomUUID();
const ns = id.replace(/[^a-z0-9]/g, "");
const fileBase = displayName.replace(/\s+/g, "-");

const write = (rel, content) => {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, typeof content === "string" ? content : content.toPNG());
};

const rpUuid = uuid();

write(
  "addon.json",
  JSON.stringify(
    {
      id,
      name: displayName,
      version: "1.0.0",
      file: fileBase,
      description: "",
      packs: {
        bp: { folder: "bp", label: `${displayName} BP` },
        rp: { folder: "rp", label: `${displayName} RP` },
      },
    },
    null,
    2,
  ) + "\n",
);

write(
  "bp/manifest.json",
  JSON.stringify(
    {
      format_version: 2,
      header: {
        name: `${displayName} BP`,
        description: "",
        uuid: uuid(),
        version: [1, 0, 0],
        min_engine_version: [1, 21, 0],
      },
      modules: [
        { type: "data", uuid: uuid(), version: [1, 0, 0] },
        {
          type: "script",
          language: "javascript",
          entry: "scripts/main.js",
          uuid: uuid(),
          version: [1, 0, 0],
        },
      ],
      dependencies: [
        { module_name: "@minecraft/server", version: "2.12.0" },
        { uuid: rpUuid, version: [1, 0, 0] },
      ],
    },
    null,
    2,
  ) + "\n",
);

write(
  "rp/manifest.json",
  JSON.stringify(
    {
      format_version: 2,
      header: {
        name: `${displayName} RP`,
        description: "",
        uuid: rpUuid,
        version: [1, 0, 0],
        min_engine_version: [1, 21, 0],
      },
      modules: [{ type: "resources", uuid: uuid(), version: [1, 0, 0] }],
    },
    null,
    2,
  ) + "\n",
);

write(
  "bp/scripts/main.js",
  `import { system, world } from "@minecraft/server";

// Runs once when the world loads.
world.afterEvents.worldLoad.subscribe(() => {
  console.log("[${ns}] script loaded");
});

// Runs 20 times per second. Keep it cheap.
system.runInterval(() => {
  for (const player of world.getAllPlayers()) {
    // player.onScreenDisplay.setActionBar("hello");
  }
}, 1);
`,
);

write("bp/texts/en_US.lang", `pack.name=${displayName} BP\npack.description=\n`);
write("rp/texts/en_US.lang", `pack.name=${displayName} RP\npack.description=\n`);
write("bp/texts/languages.json", '["en_US"]\n');
write("rp/texts/languages.json", '["en_US"]\n');

// Simple gradient pack icons.
for (const pack of ["bp", "rp"]) {
  const icon = new Canvas(128, 128);
  icon.vgrad(0, 0, 128, 128, [30, 34, 46, 255], [10, 12, 18, 255]);
  icon.rect(0, 60, 128, 8, pack === "bp" ? [86, 236, 255, 255] : [255, 158, 48, 255]);
  savePNG(path.join(dir, pack, "pack_icon.png"), icon);
}

console.log(`created ${path.relative(process.cwd(), dir)}/`);
console.log("next: edit it, then `npm run build` and double-click the .mcaddon in that folder.");
