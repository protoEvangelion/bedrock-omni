// Generates the GameTest arena structure (tests/gametest/structures/arena.mcstructure):
// a tall box of air with a stone floor. Bedrock structures are little-endian NBT.
//
//   node tests/make-structure.mjs [width] [height] [depth]
import nbt from "prismarine-nbt";
import fs from "node:fs";
import path from "node:path";

const width = Number(process.argv[2] ?? 11);
const height = Number(process.argv[3] ?? 90);
const depth = Number(process.argv[4] ?? 11);
const total = width * height * depth;

const AIR_VERSION = 18168865;

// index 0 = air, index 1 = stone floor
const blockPalette = [
  { name: { type: "string", value: "minecraft:air" }, states: { type: "compound", value: {} }, version: { type: "int", value: AIR_VERSION } },
  { name: { type: "string", value: "minecraft:stone" }, states: { type: "compound", value: {} }, version: { type: "int", value: AIR_VERSION } },
];

const blocks = new Array(total).fill(0);
const index = (x, y, z) => (y * depth + z) * width + x;
for (let z = 0; z < depth; z++) {
  for (let x = 0; x < width; x++) {
    blocks[index(x, 0, z)] = 1; // stone floor at y = 0
  }
}

const root = {
  format_version: { type: "int", value: 1 },
  size: { type: "list", value: { type: "int", value: [width, height, depth] } },
  structure_world_origin: { type: "list", value: { type: "int", value: [0, 0, 0] } },
  structure: {
    type: "compound",
    value: {
      block_indices: {
        type: "list",
        value: {
          type: "list",
          value: [
            { type: "int", value: blocks },
            { type: "int", value: new Array(total).fill(-1) },
          ],
        },
      },
      entities: { type: "list", value: { type: "compound", value: [] } },
      palette: {
        type: "compound",
        value: {
          default: {
            type: "compound",
            value: {
              block_palette: { type: "list", value: { type: "compound", value: blockPalette } },
              block_position_data: { type: "compound", value: {} },
            },
          },
        },
      },
    },
  },
};

const out = path.join(import.meta.dirname, "gametest", "structures", "utils", "arena.mcstructure");
fs.mkdirSync(path.dirname(out), { recursive: true });
const body = nbt.writeUncompressed({ type: "compound", name: "", value: root }, "little");
fs.writeFileSync(out, body);
console.log(`wrote ${out} (${body.length} bytes) ${width}x${height}x${depth}`);
