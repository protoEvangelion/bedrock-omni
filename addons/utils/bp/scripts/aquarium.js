import { EquipmentSlot, system, world } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";

// ---------------------------------------------------------------------------
// Jellyfish Aquarium
//
// Using the item builds a sealed 5x5x5 glass tank full of water with a few
// fish in it. Using (right-clicking) any block of a tank hands out a random
// positive potion effect to the player who touched it, with a short cooldown so
// it cannot be spammed. Tanks are remembered in a world dynamic property.
// ---------------------------------------------------------------------------

const STORE = "ut_aquariums";
const tanks = new Map();
const cooldown = new Map();

const keyOf = (t) => `${t.d}|${t.x1},${t.y1},${t.z1}|${t.x2},${t.y2},${t.z2}`;

function load() {
  try {
    const raw = world.getDynamicProperty(STORE);
    if (typeof raw !== "string" || !raw) return;
    for (const entry of JSON.parse(raw)) {
      if (entry && typeof entry.x1 === "number") tanks.set(keyOf(entry), entry);
    }
  } catch {
    /* ignore */
  }
}

function save() {
  try {
    world.setDynamicProperty(STORE, JSON.stringify([...tanks.values()]));
  } catch {
    /* ignore */
  }
}

function snapAxis(view) {
  if (Math.abs(view.x) >= Math.abs(view.z)) return { x: view.x >= 0 ? 1 : -1, z: 0 };
  return { x: 0, z: view.z >= 0 ? 1 : -1 };
}

function fill(dimension, a, b, block) {
  try {
    dimension.runCommand(`fill ${a.x} ${a.y} ${a.z} ${b.x} ${b.y} ${b.z} ${block}`);
    return true;
  } catch (err) {
    try {
      console.warn(`[aquarium] fill failed: ${err}`);
    } catch {
      /* ignore */
    }
    return false;
  }
}

function placeTank(player, clickBlock) {
  const size = CONFIG.aquarium.size;
  const half = Math.floor(size / 2);
  const d = snapAxis(player.getViewDirection());
  const p = { x: -d.z, z: d.x };
  const bx = clickBlock.x + d.x;
  const bz = clickBlock.z + d.z;
  const by = clickBlock.y + 1;

  const x1 = bx + p.x * -half;
  const z1 = bz + p.z * -half;
  const x2 = bx + p.x * half + d.x * (size - 1);
  const z2 = bz + p.z * half + d.z * (size - 1);
  const y1 = by;
  const y2 = by + size - 1;

  const dimension = player.dimension;
  // glass shell, then hollow it out with water
  if (!fill(dimension, { x: x1, y: y1, z: z1 }, { x: x2, y: y2, z: z2 }, "minecraft:glass")) return;
  fill(
    dimension,
    { x: Math.min(x1, x2) + 1, y: y1 + 1, z: Math.min(z1, z2) + 1 },
    { x: Math.max(x1, x2) - 1, y: y2 - 1, z: Math.max(z1, z2) - 1 },
    "minecraft:water",
  );

  // Jellyfish: our own entity (Bedrock has none), a pink dome that floats.
  try {
    const cx = (x1 + x2) / 2 + 0.5;
    const cz = (z1 + z2) / 2 + 0.5;
    for (let i = 0; i < 3; i++) {
      dimension.spawnEntity("utils:jellyfish", {
        x: cx + (i - 1) * 0.7,
        y: y1 + 1.5 + i * 0.6,
        z: cz + ((i % 2) - 0.5) * 0.7,
      });
    }
  } catch (err) {
    try {
      console.warn(`[aquarium] jellyfish spawn failed: ${err}`);
    } catch {
      /* ignore */
    }
  }

  const tank = {
    d: dimension.id,
    x1: Math.min(x1, x2),
    y1,
    z1: Math.min(z1, z2),
    x2: Math.max(x1, x2),
    y2,
    z2: Math.max(z1, z2),
  };
  tanks.set(keyOf(tank), tank);
  save();
  try {
    console.log(`[aquarium] built 5x5 tank at ${tank.x1},${tank.y1},${tank.z1}`);
  } catch {
    /* ignore */
  }
}

// The aquarium is single use: one tank per item. Creative keeps the item.
function consumeAquarium(player) {
  try {
    const gamemode = typeof player.getGameMode === "function" ? player.getGameMode() : player.gameMode;
    if (gamemode === "creative") return;
    const equippable = player.getComponent("minecraft:equippable");
    if (!equippable) return;
    const item = equippable.getEquipment(EquipmentSlot.Mainhand);
    if (!item || item.typeId !== IDS.aquarium) return;
    if (item.amount > 1) {
      item.amount -= 1;
      equippable.setEquipment(EquipmentSlot.Mainhand, item);
    } else {
      equippable.setEquipment(EquipmentSlot.Mainhand);
    }
  } catch {
    /* ignore */
  }
}

function tankAt(dimensionId, block) {
  for (const tank of tanks.values()) {
    if (tank.d !== dimensionId) continue;
    if (
      block.x >= tank.x1 && block.x <= tank.x2 &&
      block.y >= tank.y1 && block.y <= tank.y2 &&
      block.z >= tank.z1 && block.z <= tank.z2
    ) {
      return tank;
    }
  }
  return undefined;
}

function giveBuff(player, tank) {
  const tick = system.currentTick;
  if ((cooldown.get(player.id) ?? -9999) + CONFIG.aquarium.cooldownTicks > tick) return;
  cooldown.set(player.id, tick);

  const effects = CONFIG.aquarium.effects;
  const id = effects[Math.floor(Math.random() * effects.length)];
  const span = CONFIG.aquarium.effectDurationMax - CONFIG.aquarium.effectDurationMin;
  const ticks = CONFIG.aquarium.effectDurationMin + Math.floor(Math.random() * span);
  const amplifier = Math.random() < 0.3 ? 1 : 0;
  try {
    player.addEffect(id, ticks, { amplifier, showParticles: true });
    player.playSound("random.orb", { volume: 0.5, pitch: 1.3 });
    console.log(`[aquarium] ${player.name} buffed with ${id} (${ticks}t, amp ${amplifier})`);
  } catch (err) {
    try {
      console.warn(`[aquarium] buff failed: ${err}`);
    } catch {
      /* ignore */
    }
  }
  void tank;
}

function heldAquarium(player) {
  try {
    const equippable = player.getComponent("minecraft:equippable");
    const item = equippable?.getEquipment(EquipmentSlot.Mainhand);
    return item?.typeId === IDS.aquarium;
  } catch {
    return false;
  }
}

export function initAquarium() {
  load();

  world.afterEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player || !event.block) return;
      // Some clients omit itemStack on the event; fall back to the main hand.
      if (event.itemStack?.typeId === IDS.aquarium || heldAquarium(player)) {
        placeTank(player, event.block);
        consumeAquarium(player);
        return;
      }
      const tank = tankAt(player.dimension.id, event.block);
      if (tank) giveBuff(player, tank);
    } catch (err) {
      try {
        console.warn(`[aquarium] interaction failed: ${err}`);
      } catch {
        /* ignore */
      }
    }
  });

  // Last-resort path: using the item in the air places the tank on whatever
  // block the player is looking at. If neither path fires, the item has no use
  // behaviour on this build, which is what the log line below is for.
  world.afterEvents.itemUse.subscribe((event) => {
    try {
      const player = event.source;
      if (!player || event.itemStack?.typeId !== IDS.aquarium) return;
      const hit = player.getBlockFromViewDirection({ maxDistance: 12 })?.block;
      if (!hit) {
        console.warn(`[aquarium] ${player.name} used the item but no block is in view`);
        return;
      }
      placeTank(player, hit);
      consumeAquarium(player);
    } catch (err) {
      try {
        console.warn(`[aquarium] item use failed: ${err}`);
      } catch {
        /* ignore */
      }
    }
  });
}
