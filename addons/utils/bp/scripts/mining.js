import { EquipmentSlot, system, world } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";

// ---------------------------------------------------------------------------
// Aether Omnitool: area mining, tree felling, uniform dig speed.
//
// Two ways to use it:
//   1. Mine normally. The item's digger component makes every block one hit,
//      and on break the rest of the 5x5 face (or the whole tree) follows.
//   2. Right-click a block. That is the guaranteed-instantly path: the block
//      you clicked plus its 5x5 face / tree go at once, whatever the block is,
//      independent of the item's dig speed table.
//
// Both use `setblock ... air destroy`, so loot comes from the normal tables.
// ---------------------------------------------------------------------------

// Blocks we never touch. Decking out a nether portal or a command block by
// accident is not a fun surprise.
const PROTECTED = new Set([
  "minecraft:bedrock",
  "minecraft:barrier",
  "minecraft:command_block",
  "minecraft:chain_command_block",
  "minecraft:repeating_command_block",
  "minecraft:structure_block",
  "minecraft:structure_void",
  "minecraft:jigsaw",
  "minecraft:end_portal",
  "minecraft:end_portal_frame",
  "minecraft:end_gateway",
  "minecraft:portal",
  "minecraft:light_block",
  "minecraft:deny",
  "minecraft:allow",
  "minecraft:border_block",
  "minecraft:moving_block",
]);

const LOG_SUFFIX = /(_log|_wood|_stem|_hyphae)$/;

const isLog = (typeId) => LOG_SUFFIX.test(typeId);
const isLeaves = (typeId) => typeId.endsWith("_leaves");

const key = (p) => `${p.x},${p.y},${p.z}`;

// Interaction and break events can both fire in the same tick for one action,
// so anything player-driven is debounced by tick rather than by a flag.
const lastActionTick = new Map();
function firstActionThisTick(player) {
  const tick = system.currentTick;
  if (lastActionTick.get(player.id) === tick) return false;
  lastActionTick.set(player.id, tick);
  return true;
}

const NEIGHBOURS = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

// A tree's canopy also connects diagonally, so leaves are flooded in 3D.
const NEIGHBOURS_3D = (() => {
  const out = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (dx || dy || dz) out.push([dx, dy, dz]);
      }
    }
  }
  return out;
})();

function blockAt(dimension, x, y, z) {
  try {
    return dimension.getBlock({ x, y, z });
  } catch {
    return undefined;
  }
}

// `destroy` makes the game drop the block's loot, so no manual item spawning
// and no loot-table guesswork on our side.
function breakWithDrops(dimension, x, y, z) {
  try {
    const result = dimension.runCommand(`setblock ${x} ${y} ${z} air destroy`);
    return (result?.successCount ?? 0) > 0;
  } catch {
    return false;
  }
}

function removeable(dimension, x, y, z) {
  const block = blockAt(dimension, x, y, z);
  if (!block) return false;
  if (block.isAir || block.isLiquid) return false;
  if (PROTECTED.has(block.typeId)) return false;
  return true;
}

/**
 * The 5x5 face. Which plane it is comes from the player's look direction, so
 * mining the block above your head cuts a horizontal 5x5 and mining a wall
 * cuts a vertical one - no face data needed from the game.
 */
function planeOf(center, view, radius) {
  const ax = Math.abs(view.x);
  const ay = Math.abs(view.y);
  const az = Math.abs(view.z);
  const out = [];
  if (ay >= ax && ay >= az) {
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        if (dx || dz) out.push({ x: center.x + dx, y: center.y, z: center.z + dz });
      }
    }
  } else if (ax >= az) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dz = -radius; dz <= radius; dz++) {
        if (dy || dz) out.push({ x: center.x, y: center.y + dy, z: center.z + dz });
      }
    }
  } else {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dy || dx) out.push({ x: center.x + dx, y: center.y + dy, z: center.z });
      }
    }
  }
  return out;
}

/**
 * Whole-tree felling. Breadth first over connected logs (capped), then over the
 * canopy that touches those logs, so nothing is left hanging in the air.
 */
function collectTree(dimension, origin, limits) {
  const logs = [];
  const leaves = [];
  const seenLogs = new Set([key(origin)]);
  const logQueue = [origin];
  const leafSeeds = [];

  while (logQueue.length && logs.length < limits.maxLogs) {
    const p = logQueue.shift();
    logs.push(p);
    for (const [dx, dy, dz] of NEIGHBOURS) {
      const n = { x: p.x + dx, y: p.y + dy, z: p.z + dz };
      const k = key(n);
      if (seenLogs.has(k)) continue;
      const block = blockAt(dimension, n.x, n.y, n.z);
      if (!block || block.isAir) continue;
      if (isLog(block.typeId)) {
        seenLogs.add(k);
        logQueue.push(n);
        for (const [ex, ey, ez] of NEIGHBOURS_3D) {
          const l = { x: n.x + ex, y: n.y + ey, z: n.z + ez };
          const lb = blockAt(dimension, l.x, l.y, l.z);
          if (lb && !lb.isAir && isLeaves(lb.typeId)) leafSeeds.push(l);
        }
      }
    }
  }

  if (limits.stripLeaves) {
    const seenLeaves = new Set();
    const leafQueue = leafSeeds;
    while (leafQueue.length && leaves.length < limits.maxLeaves) {
      const p = leafQueue.shift();
      const k = key(p);
      if (seenLeaves.has(k)) continue;
      seenLeaves.add(k);
      const block = blockAt(dimension, p.x, p.y, p.z);
      if (!block || block.isAir || !isLeaves(block.typeId)) continue;
      leaves.push(p);
      for (const [dx, dy, dz] of NEIGHBOURS_3D) {
        leafQueue.push({ x: p.x + dx, y: p.y + dy, z: p.z + dz });
      }
    }
  }

  return { logs, leaves };
}

function gameMode(player) {
  try {
    return typeof player.getGameMode === "function" ? player.getGameMode() : player.gameMode;
  } catch {
    return "survival";
  }
}

// One durability point per extra block, so a 25 block cut costs 24 and an
// 80 block tree costs 80. The single block the player actually mined is
// already charged by the game itself.
function wearTool(player, blocks) {
  if (blocks <= 0) return;
  if (gameMode(player) === "creative") return;
  try {
    const equippable = player.getComponent("minecraft:equippable");
    if (!equippable) return;
    const held = equippable.getEquipment(EquipmentSlot.Mainhand);
    if (!held || held.typeId !== IDS.omnitool) return;
    const durability = held.getComponent("minecraft:durability");
    if (!durability) return;
    const next = durability.damage + blocks * CONFIG.tool.durabilityPerBlock;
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
 * Remove the 5x5 face (or the whole tree) around `center`. `includeCenter` is
 * true for the right-click path, where the game has not already removed it.
 * Returns how many blocks we removed.
 */
function mineArea(player, center, typeId, includeCenter) {
  const dimension = player.dimension;
  let targets = [];

  if (isLog(typeId) && CONFIG.tool.fellTrees) {
    const tree = collectTree(dimension, center, CONFIG.tool.treeLimits);
    targets = tree.logs.concat(tree.leaves);
  } else {
    const radius = Math.floor((CONFIG.tool.areaSize - 1) / 2);
    if (radius > 0) {
      targets = planeOf(center, player.getViewDirection(), radius).slice(0, CONFIG.tool.maxBlocks);
    }
  }

  const seen = new Set();
  const queue = includeCenter ? [center, ...targets] : targets;
  let broken = 0;
  for (const p of queue) {
    const k = key(p);
    if (seen.has(k)) continue;
    seen.add(k);
    if (!removeable(dimension, p.x, p.y, p.z)) continue;
    if (breakWithDrops(dimension, p.x, p.y, p.z)) broken++;
  }

  wearTool(player, broken);
  return broken;
}

export function handleBreak(event) {
  const player = event.player;
  if (!player) return;
  // Sneak = precision mode: dig exactly the one block you hit.
  if (player.isSneaking) return;
  const held = event.itemStackBeforeBreak ?? event.itemStackAfterBreak;
  if (held?.typeId !== IDS.omnitool) return;
  if (!firstActionThisTick(player)) return;

  // The game already removed the centre block, so only the area is ours.
  const broken = mineArea(
    player,
    { x: event.block.x, y: event.block.y, z: event.block.z },
    event.brokenBlockPermutation?.type?.id ?? "",
    false,
  );
  if (broken > 0) {
    try {
      console.log(`[omnitool] ${player.name} mined ${broken} extra blocks`);
    } catch {
      /* ignore */
    }
  }
}

/**
 * Right-click path: instant, works on any block regardless of dig speed. This
 * is the "make it actually mine" fallback for blocks that are not in any of the
 * tool's digger tag families.
 */
function heldId(player) {
  try {
    return player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand)?.typeId;
  } catch {
    return undefined;
  }
}

export function handleUse(event) {
  const player = event.player;
  if (!player) return;
  // Some callers (simulated players, scripted interactions) omit itemStack, so
  // fall back to what is actually in the main hand.
  const using = event.itemStack?.typeId ?? heldId(player);
  if (using !== IDS.omnitool) return;
  if (!firstActionThisTick(player)) return;

  const block = event.block;
  if (!block) return;
  if (PROTECTED.has(block.typeId)) return;

  const broken = mineArea(player, { x: block.x, y: block.y, z: block.z }, block.typeId, true);
  try {
    console.log(`[omnitool] ${player.name} instant-mined ${broken} blocks at ${block.x},${block.y},${block.z}`);
  } catch {
    /* ignore */
  }
}

export function initOmnitool() {
  world.afterEvents.playerBreakBlock.subscribe((event) => {
    try {
      handleBreak(event);
    } catch (err) {
      console.warn(`[omnitool] break handler failed: ${err}`);
    }
  });

  world.afterEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      handleUse(event);
    } catch (err) {
      console.warn(`[omnitool] use handler failed: ${err}`);
    }
  });
}
