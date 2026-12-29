// Preview harness: loads the REAL addon scripts (box + backpack) against the
// preview mocks and exposes a tiny scenario API for the browser to drive.
// Phase 2: also describes the mock world (voxel blocks + RP entity models) so
// the browser can render a 3D view and raycast into it.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const rpDir = path.resolve(here, "../../utils/rp");

const server = await import("@minecraft/server");
const ui = await import("@minecraft/server-ui");
const { initBox } = await import("../../utils/bp/scripts/box.js");
const { initBackpack } = await import("../../utils/bp/scripts/backpack.js");
const boxdata = await import("../../utils/bp/scripts/boxdata.js");

const { state, emit, fireScriptEvent, MockPlayer, MockEntity, ItemStack, EquipmentSlot, resetWorld, rotToDir, EnchantmentTypes } =
  server;

initBox();
initBackpack();
export const __state = state;

let player;
let boxEnt;
let worldRev = 0;

// ---------------------------------------------------------------- RP assets

function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return undefined;
  }
}

// geometry identifier -> { textureWidth, textureHeight, bones: [{ name, pivot, cubes }] }
const geoIndex = new Map();
for (const dir of ["models/entity", "models/blocks"]) {
  const abs = path.join(rpDir, dir);
  if (!fs.existsSync(abs)) continue;
  for (const f of fs.readdirSync(abs).filter((n) => n.endsWith(".geo.json"))) {
    const json = readJson(path.join(abs, f));
    for (const geo of json?.["minecraft:geometry"] ?? []) {
      const d = geo.description ?? {};
      geoIndex.set(d.identifier, {
        textureWidth: d.texture_width ?? 16,
        textureHeight: d.texture_height ?? 16,
        bounds: {
          width: d.visible_bounds_width ?? 2,
          height: d.visible_bounds_height ?? 2,
          offset: d.visible_bounds_offset ?? [0, 0, 0],
        },
        bones: (geo.bones ?? []).map((b) => ({
          name: b.name,
          pivot: b.pivot ?? [0, 0, 0],
          rotation: b.rotation ?? undefined,
          cubes: (b.cubes ?? []).map((c) => ({
            origin: c.origin ?? [0, 0, 0],
            size: c.size ?? [1, 1, 1],
            uv: c.uv ?? [0, 0],
            rotation: c.rotation ?? undefined,
            mirror: !!c.mirror,
          })),
        })),
      });
    }
  }
}

// entity typeId -> { geometry, texture }
const entityModels = new Map();
const entityDir = path.join(rpDir, "entity");
for (const f of fs.readdirSync(entityDir).filter((n) => n.endsWith(".entity.json"))) {
  const json = readJson(path.join(entityDir, f));
  const d = json?.["minecraft:client_entity"]?.description;
  if (!d?.identifier) continue;
  const geoId = d.geometry?.default;
  const tex = d.textures?.default;
  entityModels.set(d.identifier, {
    geometry: geoId,
    texture: tex ? `/rp/${tex}.png` : null,
  });
}

// utils:<name> -> item icon URL (item_texture.json keyed by short name)
const itemTexJson = readJson(path.join(rpDir, "textures/item_texture.json"));
const itemIcons = new Map();
for (const [key, entry] of Object.entries(itemTexJson?.texture_data ?? {})) {
  const rel = typeof entry.textures === "string" ? entry.textures : entry.textures?.path;
  if (rel) itemIcons.set(`utils:${key}`, `/rp/${rel}.png`);
}

const terrainTexJson = readJson(path.join(rpDir, "textures/terrain_texture.json"));
const blockTextures = new Map();
for (const [key, entry] of Object.entries(terrainTexJson?.texture_data ?? {})) {
  const rel = typeof entry.textures === "string" ? entry.textures : entry.textures?.path;
  if (rel) blockTextures.set(`utils:${key}`, `/rp/${rel}.png`);
}

const BLOCK_COLORS = {
  "minecraft:grass_block": "#5aa84a",
  "minecraft:dirt": "#8b5a3c",
  "minecraft:stone": "#8a8a8a",
  "minecraft:cobblestone": "#6f6f6f",
  "minecraft:oak_log": "#6b5334",
  "minecraft:oak_planks": "#b08b52",
  "minecraft:oak_leaves": "#3f7d33",
  "minecraft:sand": "#dfd39a",
  "minecraft:gravel": "#9a9a9a",
  "minecraft:diamond_block": "#6fe0e8",
  "minecraft:gold_block": "#f5c542",
  "minecraft:iron_block": "#d8d8d8",
  "minecraft:emerald_block": "#34d17a",
  "minecraft:redstone_block": "#c92b2b",
  "minecraft:lapis_block": "#2b4fc9",
  "minecraft:magma_block": "#d06a2a",
  "minecraft:obsidian": "#2a2038",
  "minecraft:bricks": "#9c4a3a",
  "minecraft:red_carpet": "#b02020",
  "minecraft:water": "#3a6fd8",
  "minecraft:glass": "#bfe6f0",
  "minecraft:snow_block": "#f2f6fa",
};

function fallbackColor(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return `hsl(${h}, 45%, 55%)`;
}

// ---------------------------------------------------------------- world

/** Give a mock ItemStack the metadata a drop event can carry. */
function applyItemMeta(stack, meta) {
  if (!stack || !meta) return stack;
  if (meta.name) stack.nameTag = String(meta.name);
  if (Array.isArray(meta.lore) && meta.lore.length) stack.setLore(meta.lore);
  if (Number(meta.damage) > 0) {
    const dur = stack.getComponent("minecraft:durability");
    if (dur) dur.damage = Math.min(Number(meta.damage), Math.max(1, dur.maxDurability - 1));
  }
  if (meta.enchants && typeof meta.enchants === "object") {
    const ench = stack.getComponent("minecraft:enchantable");
    for (const [id, level] of Object.entries(meta.enchants)) {
      ench?.addEnchantment({ type: EnchantmentTypes.get(id), level: Number(level) || 1 });
    }
  }
  return stack;
}

class MockItemEntity extends MockEntity {
  constructor(typeId, amount, meta) {
    super("minecraft:item", { x: 0.5, y: 100.2, z: 1.5 }, { id: "item-" + Math.random().toString(36).slice(2, 8) });
    this.stack = applyItemMeta(new ItemStack(typeId, amount), meta);
    this.bounds = { width: 0.3, height: 0.3 };
  }
}

function seedWorld() {
  const set = (x, y, z, id) => state.blocks.set(`${x},${y},${z}`, id);
  for (let x = -4; x <= 4; x++) {
    for (let z = -4; z <= 6; z++) {
      set(x, 99, z, x === 0 && z === 2 ? "minecraft:dirt" : "minecraft:grass_block");
      set(x, 98, z, "minecraft:dirt");
      set(x, 97, z, "minecraft:stone");
    }
  }
  // scene props so the 3D view has something to look at
  set(-2, 100, 3, "minecraft:oak_log");
  set(-2, 101, 3, "minecraft:oak_log");
  set(2, 100, 3, "minecraft:oak_planks");
  set(2, 100, 4, "minecraft:diamond_block");
  set(-1, 100, 5, "minecraft:gold_block");
  set(3, 100, 1, "minecraft:stone");
  set(3, 101, 1, "minecraft:stone");
  set(-3, 100, 1, "minecraft:redstone_block");
  set(1, 100, 6, "minecraft:magma_block");
  set(-3, 100, 5, "utils:voidchest");
}

function seedBox() {
  boxEnt = new MockEntity("utils:boxstore", { x: 0.5, y: 100, z: 2.5 }, { id: "box-1" });
  boxEnt.nameTag = "Storage Box - All";
  boxEnt.bounds = { width: 0.875, height: 0.75 };
  state.entities.push(boxEnt);
  player.setDynamicProperty("ut_box_id", boxEnt.id);
  const seed = [
    ["minecraft:oak_log", 64],
    ["minecraft:oak_log", 40],
    ["minecraft:diamond", 12],
    ["minecraft:piston", 5],
    ["minecraft:redstone", 10],
    ["minecraft:iron_ingot", 23],
    ["minecraft:bread", 7],
    ["minecraft:stone", 64],
  ];
  seed.forEach(([id, n], i) => boxEnt.inventory.setItem(i, new ItemStack(id, n)));
}

function seedEntities() {
  const trash = new MockEntity("utils:trashcan", { x: -2.5, y: 100, z: 5.5 }, { id: "trashcan-1" });
  trash.bounds = { width: 0.75, height: 1.0 };
  const jelly = new MockEntity("utils:jellyfish", { x: 2.5, y: 101.2, z: 5.5 }, { id: "jellyfish-1" });
  jelly.bounds = { width: 0.5, height: 0.55 };
  const minion = new MockEntity("utils:chunkminion", { x: -3.5, y: 100, z: 0.5 }, { id: "chunkminion-1" });
  minion.bounds = { width: 0.7, height: 1.45 };
  state.entities.push(trash, jelly, minion);
  // a dropped item on the ground (visual + pickup driver)
  const drop = new MockItemEntity("minecraft:redstone", 3);
  drop.location = { x: 1.8, y: 100.2, z: 2.5 };
  state.entities.push(drop);
}

function setup() {
  resetWorld();
  ui.uiState.log.length = 0;
  player = new MockPlayer({ name: "Johnsimplesyrup", id: "player-1" });
  state.players.push(player);
  seedWorld();
  player.setDynamicProperty(
    "ut_bp_items",
    JSON.stringify({
      "minecraft:oak_log": 200,
      "minecraft:diamond": 5,
      "minecraft:piston": 3,
      "minecraft:redstone": 30,
      "minecraft:iron_ingot": 12,
      "minecraft:bread": 9,
      "minecraft:stone": 130,
      "minecraft:dirt": 44,
      "minecraft:shears": 1,
      "minecraft:magma_block": 6,
      "minecraft:red_carpet": 8,
    }),
  );
  player.inventory.setItem(0, new ItemStack("utils:box", 1));
  player.equipment.set(EquipmentSlot.Mainhand, new ItemStack("utils:box", 1));
  seedBox();
  seedEntities();
  server.state.messages.length = 0;
  worldRev++;
}

function activePlayer() {
  return player;
}

function entityById(id) {
  return state.entities.find((e) => e.id === id);
}

function blockAt002() {
  return player.dimension.getBlock({ x: 0, y: 99, z: 2 });
}

/** Point the player's camera at a world position (so the mock raycasts agree). */
function lookAt(target) {
  const eye = player.getHeadLocation();
  const dx = target.x - eye.x;
  const dy = target.y - eye.y;
  const dz = target.z - eye.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  const yaw = (Math.atan2(-dx, dz) * 180) / Math.PI;
  const pitch = (-Math.asin(dy / len) * 180) / Math.PI;
  player.setRotation({ y: yaw, x: pitch });
}

function entityCenter(ent) {
  const b = ent.bounds ?? { width: 0.8, height: 0.9 };
  return { x: ent.location.x, y: ent.location.y + b.height / 2, z: ent.location.z };
}

function aimAtEntity(ent) {
  lookAt(entityCenter(ent));
}

/** Aim at the centre of a block's camera-facing side (the top, from a standing player). */
function aimAtBlock(x, y, z) {
  lookAt({ x: x + 0.5, y: y + 0.5, z: z + 0.5 });
}

/** Keep the caller's aim when the view ray already lands on that block (the
 *  browser 3D view sends look_at at the clicked face point first); otherwise
 *  re-aim at the block centre. */
function ensureAimedAtBlock(x, y, z) {
  const cur = player.getBlockFromViewDirection({ maxDistance: 6 });
  const b = cur?.block?.location;
  if (!b || b.x !== x || b.y !== y || b.z !== z) aimAtBlock(x, y, z);
}

function interactBlock(x, y, z) {
  const block = player.dimension.getBlock({ x, y, z });
  const ev = { player, block, itemStack: player.equipment.get(EquipmentSlot.Mainhand), cancel: false };
  emit("before:playerInteractWithBlock", ev);
  return ev;
}

function interactEntity(ent) {
  const ev = { player, target: ent, cancel: false };
  emit("before:playerInteractWithEntity", ev);
  return ev;
}

function handleEvent(body) {
  switch (body.type) {
    case "reset":
      setup();
      return { ok: true };
    case "look": {
      player.setRotation({ x: Number(body.pitch) || 0, y: Number(body.yaw) || 0 });
      worldRev++;
      return { ok: true, rotation: player.getRotation() };
    }
    case "look_at": {
      lookAt({ x: Number(body.x), y: Number(body.y), z: Number(body.z) });
      worldRev++;
      return { ok: true, rotation: player.getRotation() };
    }
    case "move": {
      player.teleport({ x: Number(body.x), y: Number(body.y), z: Number(body.z) });
      worldRev++;
      return { ok: true };
    }
    case "sneak": {
      player.isSneaking = !!body.on;
      worldRev++;
      return { ok: true, sneaking: player.isSneaking };
    }
    case "place_box_item": {
      player.equipment.set(EquipmentSlot.Mainhand, new ItemStack("utils:box", 1));
      emit("after:itemUse", { source: player, itemStack: { typeId: "utils:box" } });
      worldRev++;
      return { ok: true };
    }
    case "punch_box": {
      // legacy driver: aim at the box first so mock raycasts match
      aimAtEntity(boxEnt);
      emit("after:entityHitEntity", { damagingEntity: player, hitEntity: boxEnt });
      worldRev++;
      return { ok: true };
    }
    case "sneak_tap_box": {
      player.isSneaking = true;
      const ev = interactEntity(boxEnt);
      player.isSneaking = false;
      worldRev++;
      return { ok: true, cancel: ev.cancel };
    }
    case "hit_entity": {
      const ent = entityById(body.id);
      if (!ent) return { ok: false, error: "no such entity: " + body.id };
      aimAtEntity(ent);
      if (body.sneak !== undefined) player.isSneaking = !!body.sneak;
      emit("after:entityHitEntity", { damagingEntity: player, hitEntity: ent });
      if (body.sneak !== undefined) player.isSneaking = false;
      worldRev++;
      return { ok: true, entity: ent.typeId };
    }
    case "interact_entity": {
      const ent = entityById(body.id);
      if (!ent) return { ok: false, error: "no such entity: " + body.id };
      aimAtEntity(ent);
      player.isSneaking = !!body.sneak;
      const ev = interactEntity(ent);
      player.isSneaking = false;
      worldRev++;
      return { ok: true, cancel: ev.cancel };
    }
    case "interact_block": {
      const { x, y, z } = body;
      ensureAimedAtBlock(x, y, z);
      player.isSneaking = !!body.sneak;
      const before = interactBlock(x, y, z);
      let after;
      if (!before.cancel) {
        after = { player, block: before.block, itemStack: before.itemStack };
        emit("after:playerInteractWithBlock", after);
      }
      player.isSneaking = false;
      worldRev++;
      return { ok: true, cancel: before.cancel };
    }
    case "break_block": {
      const { x, y, z } = body;
      ensureAimedAtBlock(x, y, z);
      player.isSneaking = !!body.sneak;
      const block = player.dimension.getBlock({ x, y, z });
      const itemStack = player.equipment.get(EquipmentSlot.Mainhand);
      const before = { player, block, itemStack, cancel: false };
      emit("before:playerBreakBlock", before);
      let broke = false;
      if (!before.cancel) {
        block.setType("minecraft:air");
        state.blocks.delete(`${x},${y},${z}`);
        emit("after:playerBreakBlock", {
          player,
          block,
          itemStack,
          brokenBlockPermutation: { type: { id: before.block.typeId } },
        });
        broke = true;
      }
      player.isSneaking = false;
      worldRev++;
      return { ok: true, cancel: before.cancel, broke };
    }
    case "open_backpack": {
      player.equipment.set(EquipmentSlot.Chest, new ItemStack("utils:backpack", 1));
      player.isSneaking = true;
      emit("after:playerInteractWithBlock", { player, block: blockAt002(), itemStack: undefined });
      player.isSneaking = false;
      worldRev++;
      return { ok: true };
    }
    case "wear_backpack": {
      player.equipment.set(EquipmentSlot.Chest, new ItemStack("utils:backpack", 1));
      worldRev++;
      return { ok: true };
    }
    case "equip_hand": {
      player.equipment.set(
        EquipmentSlot.Mainhand,
        new ItemStack(body.typeId || "minecraft:diamond", Number(body.amount) || 1),
      );
      worldRev++;
      return { ok: true };
    }
    case "clear_hand": {
      player.equipment.delete(EquipmentSlot.Mainhand);
      worldRev++;
      return { ok: true };
    }
    case "remove_backpack": {
      player.equipment.delete(EquipmentSlot.Chest);
      worldRev++;
      return { ok: true };
    }
    case "pickup": {
      // pick up the named drop entity if one exists, else spawn a fresh drop
      let ent = body.id ? entityById(body.id) : undefined;
      if (!ent) {
        ent = new MockItemEntity(body.typeId || "minecraft:diamond", Number(body.amount) || 1, body.meta);
        ent.bounds = { width: 0.3, height: 0.3 };
        state.entities.push(ent);
      } else if (body.typeId || body.meta) {
        // re-skin the existing drop so the scenario can pick a different item
        const stack = new ItemStack(body.typeId || ent.stack?.typeId, Number(body.amount) || ent.stack?.amount || 1);
        ent.stack = applyItemMeta(stack, body.meta);
      }
      const ev = { entity: player, item: ent, cancel: false };
      emit("before:entityItemPickup", ev);
      worldRev++;
      return { ok: true, cancel: ev.cancel, entityId: ent.id };
    }
    case "scriptevent": {
      fireScriptEvent(body.id, body.message || "", player);
      worldRev++;
      return { ok: true };
    }
    case "button": {
      // controller/keyboard button press as the client reports it
      const button = body.button || "Jump";
      const newButtonState = body.state || "Pressed";
      emit("after:playerButtonInput", { player, button, newButtonState });
      worldRev++;
      return { ok: true, button, newButtonState };
    }
    case "close_form": {
      return ui.handleFormAction({ type: "form_cancel" });
    }
    case "close_container": {
      // the player closes the set-down backpack screen
      const ent = state.entities.find((e) => e.typeId === "utils:bpstore");
      if (!ent) return { ok: false, error: "no backpack entity" };
      emit("after:entityContainerClosed", { entity: ent, closeSource: "Player" });
      worldRev++;
      return { ok: true, id: ent.id };
    }
    case "take_from_container": {
      // the player drags stacks out of the set-down backpack into their inventory
      const ent = state.entities.find((e) => e.typeId === "utils:bpstore");
      if (!ent) return { ok: false, error: "no backpack entity" };
      const inv = player.getComponent("minecraft:inventory").container;
      let moved = 0;
      for (let i = 0; i < ent.inventory.size; i++) {
        const it = ent.inventory.getItem(i);
        if (!it) continue;
        if (body.typeId && it.typeId !== body.typeId) continue;
        if (body.slot !== undefined && i !== body.slot) continue;
        ent.inventory.setItem(i, undefined);
        inv.addItem(it);
        moved++;
        if (body.slot !== undefined || body.typeId) break;
      }
      worldRev++;
      return { ok: true, moved };
    }
    default:
      return { ok: false, error: "unknown event " + body.type };
  }
}

function inventorySummary(container) {
  const out = [];
  for (let i = 0; i < container.size; i++) {
    const it = container.getItem(i);
    if (!it) continue;
    const row = { slot: i, id: it.typeId, amount: it.amount };
    if (it.nameTag) row.name = it.nameTag;
    if (it._ench?.length) row.ench = Object.fromEntries(it._ench.map((e) => [e.id, e.level]));
    if (it._lore?.length) row.lore = [...it._lore];
    if (it.durability?.damage) row.damage = it.durability.damage;
    out.push(row);
  }
  return out;
}

function backpackCounts() {
  // mirror of the addon store: legacy single blob plus the ut_bp_items_N shards
  const out = {};
  const merge = (raw) => {
    try {
      const obj = JSON.parse(raw ?? "{}");
      for (const [k, n] of Object.entries(obj ?? {})) {
        const v = Math.floor(Number(n));
        if (k && Number.isFinite(v) && v > 0) out[k] = (out[k] ?? 0) + v;
      }
    } catch {
      /* ignore */
    }
  };
  merge(player.getDynamicProperty("ut_bp_items"));
  for (const [k, v] of player.props) {
    if (/^ut_bp_items_\d+$/.test(k)) merge(v);
  }
  return out;
}

function backpackCfg() {
  try {
    return JSON.parse(player.getDynamicProperty("ut_bp_cfg") ?? "");
  } catch {
    return null;
  }
}

function backpackRules() {
  const out = [];
  for (let i = 0; ; i++) {
    const raw = player.getDynamicProperty(`ut_bp_rule_${i}`);
    if (raw === undefined && i > 12) break;
    out.push(raw ? JSON.parse(raw) : { a: [], r: [] });
    if (i > 24) break;
  }
  return out;
}

function snapshot() {
  if (!player) setup();
  return {
    player: {
      name: player.name,
      sneaking: player.isSneaking,
      location: player.location,
      rotation: player.getRotation(),
      chest: player.equipment.get(EquipmentSlot.Chest)?.typeId ?? null,
      mainhand: player.equipment.get(EquipmentSlot.Mainhand)?.typeId ?? null,
      inventory: inventorySummary(player.inventory),
      boots: player.effects.has("night_vision") ? "night_vision" : null,
    },
    box: boxEnt
      ? {
          id: boxEnt.id,
          valid: boxEnt.isValid,
          nameTag: boxEnt.nameTag,
          location: boxEnt.location,
          slots: inventorySummary(boxEnt.inventory),
        }
      : null,
    backpack: {
      worn: player.equipment.get(EquipmentSlot.Chest)?.typeId === "utils:backpack",
      view: player.getDynamicProperty("ut_bp_view") ?? "all",
      page: player.getDynamicProperty("ut_bp_page") ?? 0,
      items: backpackCounts(),
      legacyPresent: player.getDynamicProperty("ut_bp_items") !== undefined,
      storageBytes: player.getDynamicPropertyTotalByteCount(),
      cfg: backpackCfg(),
      rules: backpackRules(),
    },
    messages: state.messages.slice(-8),
    errors: state.errors.slice(-8),
    entities: state.entities.map(entityDescription),
    uiLog: ui.uiState.log.slice(-10),
    groups: boxdata.defaultConfig().groups.map((g) => g.name),
  };
}

// ---------------------------------------------------------------- 3D world

function entityDescription(ent) {
  const base = {
    id: ent.id,
    typeId: ent.typeId,
    location: ent.location,
    rotation: ent.rotation ?? { x: 0, y: 0 },
    bounds: ent.bounds ?? { width: 0.8, height: 0.9 },
    nameTag: ent.nameTag ?? "",
  };
  if (ent.typeId === "minecraft:item") {
    const stack = ent.stack;
    return {
      ...base,
      kind: "item",
      item: stack
        ? {
            typeId: stack.typeId,
            amount: stack.amount,
            icon: itemIcons.get(stack.typeId) ?? null,
          }
        : null,
    };
  }
  const model = entityModels.get(ent.typeId);
  const geo = model?.geometry ? geoIndex.get(model.geometry) : undefined;
  return {
    ...base,
    kind: "entity",
    container: ent.inventory ? inventorySummary(ent.inventory) : undefined,
    model: model && geo ? { geometry: model.geometry, texture: model.texture, ...geo } : null,
  };
}

/** Everything the browser needs to draw the world and hit-test it. */
export function previewWorld() {
  if (!player) setup();
  const blocks = [];
  for (const [key, id] of state.blocks) {
    if (id === "minecraft:air") continue;
    const [x, y, z] = key.split(",").map(Number);
    blocks.push({
      x,
      y,
      z,
      id,
      color: BLOCK_COLORS[id] ?? fallbackColor(id),
      texture: blockTextures.get(id) ?? null,
    });
  }
  const origin = player.getHeadLocation();
  const dir = player.getViewDirection();
  const blockHit = server.raycastBlock(player.dimension, origin, dir, 6);
  const entityHits = server.raycastEntities(origin, dir, 6);
  return {
    rev: worldRev,
    player: {
      name: player.name,
      location: player.location,
      rotation: player.getRotation(),
      head: origin,
      viewDir: dir,
      sneaking: player.isSneaking,
      mainhand: player.equipment.get(EquipmentSlot.Mainhand)?.typeId ?? null,
      chest: player.equipment.get(EquipmentSlot.Chest)?.typeId ?? null,
      bounds: { width: 0.6, height: 1.8 },
    },
    blocks,
    entities: state.entities.map(entityDescription),
    raycast: {
      block: blockHit
        ? { x: blockHit.block.location.x, y: blockHit.block.location.y, z: blockHit.block.location.z, id: blockHit.block.typeId, face: blockHit.face, distance: blockHit.distance }
        : null,
      entities: entityHits.map((h) => ({ id: h.entity.id, typeId: h.entity.typeId, distance: h.distance })),
    },
  };
}

setup();

export function previewState() {
  return {
    form: ui.serializePending(),
    snapshot: snapshot(),
    activePlayer: activePlayer()?.name,
  };
}

export function previewAction(body) {
  if (body && typeof body.type === "string" && body.type.startsWith("form_")) {
    return ui.handleFormAction(body);
  }
  return handleEvent(body);
}
