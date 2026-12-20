import { EquipmentSlot, system, world } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";

// ---------------------------------------------------------------------------
// Road Tool: cut a flat strip at the level of the block you hit.
//
//   5 wide x 50 long x 1 tall, at the Y of the block you broke: 2 blocks to the
//   left of you, your column, 2 to the right, and 50 blocks forward along the
//   nearest horizontal axis you are facing.
//
// One `fill ... air` command does the whole strip, so it lands in a single tick.
// Both left-click (break) and right-click (use) trigger it; sneak disables it so
// you can still mine normally with the tool in hand.
// ---------------------------------------------------------------------------

function snapAxis(view) {
  if (Math.abs(view.x) >= Math.abs(view.z)) return { x: view.x >= 0 ? 1 : -1, z: 0 };
  return { x: 0, z: view.z >= 0 ? 1 : -1 };
}

function gameMode(player) {
  try {
    return typeof player.getGameMode === "function" ? player.getGameMode() : player.gameMode;
  } catch {
    return "survival";
  }
}

// Interaction and break can both fire for one action, so debounce by tick.
const lastUseTick = new Map();
function firstThisTick(player) {
  const tick = system.currentTick;
  if (lastUseTick.get(player.id) === tick) return false;
  lastUseTick.set(player.id, tick);
  return true;
}

function wear(player) {
  if (gameMode(player) === "creative") return;
  try {
    const equippable = player.getComponent("minecraft:equippable");
    if (!equippable) return;
    const held = equippable.getEquipment(EquipmentSlot.Mainhand);
    if (!held || held.typeId !== IDS.roadTool) return;
    const durability = held.getComponent("minecraft:durability");
    if (!durability) return;
    const next = durability.damage + CONFIG.tool.road.durabilityPerUse;
    if (next >= durability.maxDurability) {
      equippable.setEquipment(EquipmentSlot.Mainhand);
      try {
        player.playSound("random.break", { volume: 0.9, pitch: 1 });
      } catch {
        /* ignore */
      }
      return;
    }
    durability.damage = next;
    equippable.setEquipment(EquipmentSlot.Mainhand, held);
  } catch {
    /* ignore */
  }
}

/**
 * Clear the strip. `levelY` is the Y of the block that was hit, so the grade is
 * whatever layer you are standing on / pointing at.
 */
export function cutStrip(player, levelY) {
  const rd = CONFIG.tool.road;
  const dir = snapAxis(player.getViewDirection());
  const perp = { x: -dir.z, z: dir.x };
  const half = Math.floor(rd.width / 2);
  const level = Math.floor(levelY);

  const px = Math.floor(player.location.x);
  const pz = Math.floor(player.location.z);
  const endX = px + dir.x * (rd.length - 1);
  const endZ = pz + dir.z * (rd.length - 1);

  // Corners of the slab: start - half width, to end + half width, one Y layer.
  const x1 = px + perp.x * -half;
  const z1 = pz + perp.z * -half;
  const x2 = endX + perp.x * half;
  const z2 = endZ + perp.z * half;

  const block = rd.pave ? rd.paveBlock : "minecraft:air";
  let ok = false;
  try {
    player.dimension.runCommand(`fill ${x1} ${level} ${z1} ${x2} ${level} ${z2} ${block}`);
    ok = true;
  } catch (err) {
    try {
      console.warn(`[roadtool] fill failed: ${err}`);
    } catch {
      /* ignore */
    }
  }

  if (ok) {
    wear(player);
    try {
      player.playSound(rd.pave ? "dig.stone" : "random.grass_break", { volume: 0.6, pitch: 0.9 });
    } catch {
      /* ignore */
    }
    try {
      console.log(
        `[roadtool] ${player.name} cut ${rd.width}x${rd.length} at y=${level} from ${px},${pz} facing ${dir.x},${dir.z}`,
      );
    } catch {
      /* ignore */
    }
  }
  return ok;
}

function isRoadTool(item) {
  return item?.typeId === IDS.roadTool;
}

export function initRoadTool() {
  // Left-click: break a block with the tool in hand.
  world.afterEvents.playerBreakBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player || player.isSneaking) return;
      const held = event.itemStackBeforeBreak ?? event.itemStackAfterBreak;
      if (!isRoadTool(held)) return;
      if (!firstThisTick(player)) return;
      cutStrip(player, event.block.y);
    } catch (err) {
      try {
        console.warn(`[roadtool] break handler failed: ${err}`);
      } catch {
        /* ignore */
      }
    }
  });

  // Right-click: same strip, anchored on the block you used.
  world.afterEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player || player.isSneaking) return;
      if (!isRoadTool(event.itemStack)) return;
      if (!firstThisTick(player)) return;
      cutStrip(player, event.block.y);
    } catch (err) {
      try {
        console.warn(`[roadtool] use handler failed: ${err}`);
      } catch {
        /* ignore */
      }
    }
  });
}
