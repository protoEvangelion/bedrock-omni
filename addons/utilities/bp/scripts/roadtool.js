import { EquipmentSlot, world } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";

// ---------------------------------------------------------------------------
// Road Tool: one right-click lays a flat strip, 5 wide x 50 long x 5 tall,
// running from the player along the nearest horizontal axis.
//
// The whole thing is 4 `fill` commands per slice group because the strip is
// axis aligned after snapping - no per-block loop, so it costs one tick.
//   surface level   : paved with the surface block (fills trenches, levels bumps)
//   one layer below : hole filler only (replace air/water), so we do not eat ore
//   3 layers above  : air, so hills, stumps and overhangs get cut down to grade
// ---------------------------------------------------------------------------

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
      console.warn(`[roadtool] fill failed: ${err}`);
    } catch {
      /* ignore */
    }
    return false;
  }
}

function fillReplace(dimension, a, b, block, replaced) {
  try {
    dimension.runCommand(`fill ${a.x} ${a.y} ${a.z} ${b.x} ${b.y} ${b.z} ${block} replace ${replaced}`);
    return true;
  } catch {
    return false;
  }
}

function wear(player) {
  try {
    const gamemode = typeof player.getGameMode === "function" ? player.getGameMode() : player.gameMode;
    if (gamemode === "creative") return;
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

export function buildRoad(player) {
  const rd = CONFIG.tool.road;
  const dir = snapAxis(player.getViewDirection());
  const perp = { x: -dir.z, z: dir.x };
  const half = Math.floor(rd.width / 2);

  const px = Math.floor(player.location.x);
  const pz = Math.floor(player.location.z);
  // Grade = the top of the block the player is standing on.
  const surfaceY = Math.floor(player.location.y) - 1;

  const startX = px;
  const startZ = pz;
  const endX = px + dir.x * (rd.length - 1);
  const endZ = pz + dir.z * (rd.length - 1);

  const a = { x: startX + perp.x * -half, z: startZ + perp.z * -half };
  const b = { x: endX + perp.x * half, z: endZ + perp.z * half };

  const dimension = player.dimension;

  // 1 + 2: pave the surface, then plug holes one layer down.
  fill(dimension, { x: a.x, y: surfaceY, z: a.z }, { x: b.x, y: surfaceY, z: b.z }, rd.surface);
  fillReplace(
    dimension,
    { x: a.x, y: surfaceY - 1, z: a.z },
    { x: b.x, y: surfaceY - 1, z: b.z },
    rd.bed,
    "minecraft:air",
  );
  fillReplace(
    dimension,
    { x: a.x, y: surfaceY - 1, z: a.z },
    { x: b.x, y: surfaceY - 1, z: b.z },
    rd.bed,
    "minecraft:water",
  );

  // 3: cut everything above grade (height - 2 = 3 layers for height 5).
  const clearTop = surfaceY + (rd.height - 2);
  if (rd.clearAbove && clearTop > surfaceY) {
    fill(
      dimension,
      { x: a.x, y: surfaceY + 1, z: a.z },
      { x: b.x, y: clearTop, z: b.z },
      "minecraft:air",
    );
  }

  wear(player);
  try {
    player.playSound("dig.stone", { volume: 0.7, pitch: 0.8 });
  } catch {
    /* ignore */
  }
}

export function initRoadTool() {
  world.afterEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      if (!event.isFirstEvent) return;
      if (event.itemStack?.typeId !== IDS.roadTool) return;
      buildRoad(event.player);
    } catch (err) {
      try {
        console.warn(`[roadtool] failed: ${err}`);
      } catch {
        /* ignore */
      }
    }
  });
}
