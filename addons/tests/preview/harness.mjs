// Preview harness: loads the REAL addon scripts (box + backpack) against the
// preview mocks and exposes a tiny scenario API for the browser to drive.

const server = await import("@minecraft/server");
const ui = await import("@minecraft/server-ui");
const { initBox } = await import("../../utils/bp/scripts/box.js");
const { initBackpack } = await import("../../utils/bp/scripts/backpack.js");
const boxdata = await import("../../utils/bp/scripts/boxdata.js");

const { state, emit, fireScriptEvent, MockPlayer, MockEntity, ItemStack, EquipmentSlot, resetWorld } =
  server;

initBox();
initBackpack();
export const __state = state;

let player;
let boxEnt;

class MockItemEntity {
  constructor(typeId, amount) {
    this.id = "item-" + Math.random().toString(36).slice(2, 8);
    this.typeId = "minecraft:item";
    this.stack = new ItemStack(typeId, amount);
    this.dimension = player.dimension;
  }
  getComponent(id) {
    if (id === "minecraft:item") {
      const ent = this;
      return {
        get itemStack() {
          return ent.stack;
        },
        set itemStack(v) {
          ent.stack = v;
        },
      };
    }
    return undefined;
  }
  remove() {
    const i = state.entities.indexOf(this);
    if (i >= 0) state.entities.splice(i, 1);
    this.removed = true;
  }
}

function seedBox() {
  boxEnt = new MockEntity("utils:boxstore", { x: 0.5, y: 100, z: 2.5 }, { id: "box-1" });
  boxEnt.nameTag = "Storage Box - All";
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

function setup() {
  resetWorld();
  ui.uiState.log.length = 0;
  player = new MockPlayer({ name: "Johnsimplesyrup", id: "player-1" });
  state.players.push(player);
  state.blocks.set("0,99,2", "minecraft:dirt");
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
  seedBox();
  server.state.messages.length = 0;
}

function activePlayer() {
  return player;
}

function blockAt002() {
  return player.dimension.getBlock({ x: 0, y: 99, z: 2 });
}

function handleEvent(body) {
  switch (body.type) {
    case "reset":
      setup();
      return { ok: true };
    case "place_box_item": {
      player.equipment.set(EquipmentSlot.Mainhand, new ItemStack("utils:box", 1));
      emit("after:itemUse", { source: player, itemStack: { typeId: "utils:box" } });
      return { ok: true };
    }
    case "punch_box": {
      emit("after:entityHitEntity", { damagingEntity: player, hitEntity: boxEnt });
      return { ok: true };
    }
    case "sneak_tap_box": {
      player.isSneaking = true;
      const ev = { player, target: boxEnt, cancel: false };
      emit("before:playerInteractWithEntity", ev);
      player.isSneaking = false;
      return { ok: true, cancel: ev.cancel };
    }
    case "open_backpack": {
      player.equipment.set(EquipmentSlot.Chest, new ItemStack("utils:backpack", 1));
      player.isSneaking = true;
      emit("after:playerInteractWithBlock", { player, block: blockAt002(), itemStack: undefined });
      player.isSneaking = false;
      return { ok: true };
    }
    case "wear_backpack": {
      player.equipment.set(EquipmentSlot.Chest, new ItemStack("utils:backpack", 1));
      return { ok: true };
    }
    case "equip_hand": {
      player.equipment.set(EquipmentSlot.Mainhand, new ItemStack(body.typeId || "minecraft:diamond", Number(body.amount) || 1));
      return { ok: true };
    }
    case "remove_backpack": {
      player.equipment.delete(EquipmentSlot.Chest);
      return { ok: true };
    }
    case "pickup": {
      const ent = new MockItemEntity(body.typeId || "minecraft:diamond", Number(body.amount) || 1);
      state.entities.push(ent);
      const ev = { entity: player, item: ent, cancel: false };
      emit("before:entityItemPickup", ev);
      return { ok: true, cancel: ev.cancel };
    }
    case "scriptevent": {
      fireScriptEvent(body.id, body.message || "", player);
      return { ok: true };
    }
    case "close_form": {
      return ui.handleFormAction({ type: "form_cancel" });
    }
    default:
      return { ok: false, error: "unknown event " + body.type };
  }
}

function inventorySummary(container) {
  const out = [];
  for (let i = 0; i < container.size; i++) {
    const it = container.getItem(i);
    if (it) out.push({ slot: i, id: it.typeId, amount: it.amount });
  }
  return out;
}

function snapshot() {
  if (!player) setup();
  const cfgRaw = player.getDynamicProperty("ut_bp_items");
  let bp = {};
  try {
    bp = JSON.parse(cfgRaw ?? "{}");
  } catch {
    bp = {};
  }
  return {
    player: {
      name: player.name,
      sneaking: player.isSneaking,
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
          slots: inventorySummary(boxEnt.inventory),
        }
      : null,
    backpack: {
      worn: player.equipment.get(EquipmentSlot.Chest)?.typeId === "utils:backpack",
      view: player.getDynamicProperty("ut_bp_view") ?? "all",
      page: player.getDynamicProperty("ut_bp_page") ?? 0,
      items: bp,
    },
    messages: state.messages.slice(-8),
    errors: state.errors.slice(-8),
    uiLog: ui.uiState.log.slice(-10),
    groups: boxdata.defaultConfig().groups.map((g) => g.name),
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
