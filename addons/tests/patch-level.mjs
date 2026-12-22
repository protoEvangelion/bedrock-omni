// Enables the experiments a world needs for GameTest (Beta APIs / gametest) by
// editing level.dat. Bedrock level.dat is: 8 byte header (uint32 tag type 0x0a,
// uint32 payload length) followed by little-endian NBT.
//
//   node tests/patch-level.mjs <path-to-level.dat>
import nbt from "prismarine-nbt";
import fs from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("usage: node tests/patch-level.mjs <level.dat>");
  process.exit(1);
}

const raw = fs.readFileSync(file);
const HEADER = 8;
const header = raw.subarray(0, HEADER);
const payload = raw.subarray(HEADER);

const parsed = nbt.parseUncompressed(payload, "little");
const root = parsed.value;
const experiments = root.experiments?.value;
if (!experiments) {
  console.error("no experiments compound in level.dat");
  process.exit(1);
}
console.log("before:", JSON.stringify(experiments));

const ENABLE = ["experiments_ever_used", "saved_with_toggled_experiments", "gametest", "beta_apis", "data_driven_items"];
for (const key of ENABLE) {
  if (experiments[key]) experiments[key].value = 1;
  else experiments[key] = { type: "byte", value: 1 };
}
console.log("after: ", JSON.stringify(experiments));

const body = nbt.writeUncompressed({ type: "compound", name: "", value: root }, "little");
const out = Buffer.alloc(HEADER + body.length);
header.copy(out, 0);
out.writeUInt32LE(body.length, 4);
body.copy(out, HEADER);
fs.writeFileSync(file, out);
console.log(`patched ${file}`);
