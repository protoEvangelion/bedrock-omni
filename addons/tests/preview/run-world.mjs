// Phase 2 component tests: the 3D world description + raycast-driven events.
// Same bridge the browser 3D view uses. Run: node tests/preview/run-world.mjs
import assert from "node:assert/strict";
import { register } from "node:module";

register("./preview-loader.mjs", import.meta.url);
const harness = await import("./harness.mjs");

const results = [];
const sleep = (ms = 15) => new Promise((r) => setTimeout(r, ms));

async function step(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  } catch (e) {
    results.push({ name, ok: false, error: e });
    console.log(`  FAIL  ${name}\n        ${e.message}`);
  }
}

const st = () => harness.previewState();
const world = () => harness.previewWorld();
const form = () => st().form;
const snap = () => st().snapshot;
async function act(body) {
  const r = harness.previewAction(body);
  await sleep();
  return r;
}
async function clickAction(index) {
  const r = harness.previewAction({ type: "form_action", index });
  assert.ok(r.ok, `form_action failed: ${r.error}`);
  await sleep();
}
async function clickCustom(row, col) {
  const r = harness.previewAction({ type: "form_custom_click", row, col });
  assert.ok(r.ok, `custom click failed: ${r.error}`);
  await sleep();
}

// ---------------------------------------------------------------- world payload
await act({ type: "reset" });

await step("world: terrain + props are described with colours", async () => {
  const w = world();
  assert.ok(w.blocks.length >= 200, `expected a seeded world, got ${w.blocks.length} blocks`);
  const grass = w.blocks.find((b) => b.id === "minecraft:grass_block");
  assert.ok(grass, "grass_block present");
  assert.equal(grass.color, "#5aa84a");
  const log = w.blocks.find((b) => b.id === "minecraft:oak_log");
  assert.ok(log, "oak_log prop present");
  assert.ok(w.blocks.some((b) => b.id === "minecraft:diamond_block"));
});

await step("world: custom RP block carries its terrain texture URL", async () => {
  const w = world();
  const voidchest = w.blocks.find((b) => b.id === "utils:voidchest");
  assert.ok(voidchest, "voidchest block in scene");
  assert.equal(voidchest.texture, "/rp/textures/blocks/voidchest.png");
  const vanilla = w.blocks.find((b) => b.id === "minecraft:stone");
  assert.equal(vanilla.texture, null, "vanilla blocks have no RP texture");
});

await step("world: entities carry RP geometry (bones + cubes) and texture", async () => {
  const w = world();
  const box = w.entities.find((e) => e.id === "box-1");
  assert.equal(box.kind, "entity");
  assert.equal(box.model.geometry, "geometry.boxstore");
  assert.equal(box.model.texture, "/rp/textures/entity/boxstore.png");
  assert.equal(box.model.textureWidth, 16);
  assert.ok(box.model.bones[0].cubes.length >= 2);
  assert.deepEqual(box.model.bones[0].cubes[0].origin, [-6, 0, -6]);
  assert.deepEqual(box.model.bones[0].cubes[0].size, [12, 9, 12]);
  for (const id of ["utils:trashcan", "utils:jellyfish", "utils:chunkminion"]) {
    const e = w.entities.find((x) => x.typeId === id);
    assert.ok(e?.model?.bones?.length, `${id} has geometry`);
  }
});

await step("world: dropped item entity exposes its item icon", async () => {
  const w = world();
  const drop = w.entities.find((e) => e.kind === "item" && e.item?.typeId === "minecraft:redstone");
  assert.ok(drop, "dropped redstone entity present");
  assert.equal(drop.item.icon, null, "vanilla item has no add-on icon (browser draws a fallback tile)");
  const p = harness.__state.players[0];
  p.dimension.spawnItem({ typeId: "utils:backpack", amount: 1, maxAmount: 1 }, { x: 4.5, y: 100, z: 6.5 });
  const withIcon = world().entities.find((e) => e.item?.typeId === "utils:backpack");
  assert.equal(withIcon.item.icon, "/rp/textures/items/backpack.png");
});

// ---------------------------------------------------------------- view raycast
await step("raycast: default view finds the Storage Box entity, ground behind it", async () => {
  const w = world();
  assert.equal(w.raycast.entities[0]?.id, "box-1");
  assert.ok(w.raycast.entities[0].distance > 1 && w.raycast.entities[0].distance < 2.5);
  assert.ok(w.raycast.block, "block raycast hits the ground behind the box");
  assert.equal(w.raycast.block.id, "minecraft:grass_block");
  assert.equal(w.raycast.block.y, 99);
});

await step("raycast: looking straight down hits the block under the player", async () => {
  await act({ type: "look", yaw: 90, pitch: 90 });
  const w = world();
  assert.deepEqual(w.raycast.block && [w.raycast.block.x, w.raycast.block.y, w.raycast.block.z], [0, 99, 0]);
  assert.equal(w.raycast.entities.length, 0);
  await act({ type: "look", yaw: 0, pitch: 31.9 });
});

await step("raycast: look_at aims the player at a world point", async () => {
  await act({ type: "look_at", x: 0.5, y: 100.375, z: 2.5 }); // box centre
  const r = snap().player.rotation;
  const w = world();
  const d = w.raycast.entities[0];
  assert.equal(d?.id, "box-1");
  assert.ok(Math.abs(r.y) < 2 && Math.abs(r.x - 31.9) < 2, `rotation ${JSON.stringify(r)}`);
});

// ---------------------------------------------------------------- events from the 3D view
await step("3d: punching the box entity opens the groups modal", async () => {
  await act({ type: "reset" });
  const r = await act({ type: "hit_entity", id: "box-1" });
  assert.ok(r.ok, r.error);
  const f = form();
  assert.equal(f.kind, "custom");
  assert.equal(f.title, "Storage Box");
});

await step("3d: sneak + interact on the box opens the groups modal too", async () => {
  await act({ type: "reset" });
  const r = await act({ type: "interact_entity", id: "box-1", sneak: true });
  assert.equal(r.cancel, true);
  assert.equal(form()?.title, "Storage Box");
});

await step("3d: interact on a block while holding the box item places/moves it there", async () => {
  await act({ type: "reset" });
  await act({ type: "close_form" });
  await act({ type: "equip_hand", typeId: "utils:box", amount: 1 });
  const r = await act({ type: "interact_block", x: 2, y: 99, z: 1 });
  assert.ok(r.ok, r.error);
  const s = snap();
  assert.equal(s.box.location.x, 2.5);
  assert.equal(s.box.location.z, 1.5);
  assert.equal(s.messages.some((m) => m.text.includes("placed")), false, "already placed -> just moves");
  assert.equal(s.errors.length, 0, "no script errors: " + JSON.stringify(s.errors));
});

await step("3d: sneak + interact on a block with empty hand opens the backpack", async () => {
  await act({ type: "reset" });
  await act({ type: "wear_backpack" });
  await act({ type: "clear_hand" });
  const r = await act({ type: "interact_block", x: 0, y: 99, z: 2, sneak: true });
  assert.ok(r.ok, r.error);
  const f = form();
  assert.equal(f?.kind, "action");
  assert.ok(String(f?.title).includes("Backpack"), f?.title);
});

await step("3d: picking up the dropped entity named by the view intercepts it", async () => {
  await act({ type: "form_cancel" });
  await act({ type: "reset" });
  const drop = world().entities.find((e) => e.kind === "item");
  const r = await act({ type: "pickup", id: drop.id });
  assert.equal(r.cancel, true, "redstone is grouped, so the pickup is intercepted");
  const after = world().entities.find((e) => e.id === drop.id);
  assert.equal(after, undefined, "picked-up entity leaves the world");
});

// ---------------------------------------------------------------- renderable-model sanity
await step("world: every scene entity model resolves to an existing RP texture", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const rpDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../utils/rp");
  for (const e of world().entities) {
    if (e.kind !== "entity" || !e.model) continue;
    const tex = path.join(rpDir, e.model.texture.replace(/^\/rp\//, ""));
    assert.ok(fs.existsSync(tex), `missing texture ${e.model.texture}`);
    assert.ok(e.model.bones.every((b) => Array.isArray(b.cubes)), "bones carry cubes");
  }
});

await step("world: rev bumps on every state-changing action (poll trigger)", async () => {
  const before = world().rev;
  await act({ type: "look", yaw: 10, pitch: 10 });
  assert.ok(world().rev > before);
});

await step("3d: breaking a block while holding the box item is cancelled", async () => {
  await act({ type: "reset" });
  await act({ type: "equip_hand", typeId: "utils:box", amount: 1 });
  const r = await act({ type: "break_block", x: 2, y: 100, z: 3 });
  assert.equal(r.cancel, true, "box.js protects blocks while the box is held");
  assert.ok(world().blocks.some((b) => b.x === 2 && b.y === 100 && b.z === 3));
});

await step("3d: breaking a block with an empty hand removes it from the world", async () => {
  await act({ type: "reset" });
  await act({ type: "clear_hand" });
  const r = await act({ type: "break_block", x: 2, y: 100, z: 3 });
  assert.equal(r.cancel, false);
  assert.equal(r.broke, true);
  assert.equal(
    world().blocks.some((b) => b.x === 2 && b.y === 100 && b.z === 3),
    false,
    "block is gone from the renderable world",
  );
});

// ---------------------------------------------------------------- summary
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} preview world tests passed`);
if (failed.length) process.exit(1);
