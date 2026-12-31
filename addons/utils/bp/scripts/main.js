import { EntityDamageCause, ItemStack, system, world } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";
import {
  clearRuntime,
  debugInfo,
  isEngineOn,
  isWearingJetpack,
  lastKnown,
  releaseEffects,
  setEngine,
  tickFlight,
} from "./flight.js";
import { renderHud } from "./hud.js";
import { grabOrRelease, releaseTether, tickTether } from "./tether.js";
import { initOmnitool } from "./mining.js";
import { initRoadTool } from "./roadtool.js";
import { initVoidChest } from "./voidchest.js";
import { initGun } from "./gun.js";
import { initLantern } from "./lantern.js";
import { initAquarium } from "./aquarium.js";
import { initTrashCan } from "./trashcan.js";
import { initBuilder } from "./buildtool.js";
import { initLavaBoots } from "./lavaboots.js";
import { initNetherHelmet } from "./netherhelmet.js";
import { initChunkLoader } from "./chunkloader.js";
import { initUiTest } from "./uitest.js";
import { initBox } from "./box.js";
import { initBackpack } from "./backpack.js";
import { initOwnerLock } from "./ownerlock.js";

// All of these work off events, so they only need subscribing.
initOmnitool();
initRoadTool();
initVoidChest();
initGun();
initLantern();
initAquarium();
initTrashCan();
initBuilder();
initLavaBoots();
initNetherHelmet();
initChunkLoader();
initUiTest();
initBox();
initBackpack();
initOwnerLock();

// ---------------------------------------------------------------------------
// The item identifiers moved from `jetpack:` to `utils:`. Swap any old jetpack
// in a joining player's inventory so their gear keeps working.
// ---------------------------------------------------------------------------
function migrateLegacyJetpack(player) {
  try {
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (!inventory) return;
    let migrated = 0;
    for (let slot = 0; slot < inventory.size; slot++) {
      const item = inventory.getItem(slot);
      if (item?.typeId !== IDS.legacyItem) continue;
      const replacement = new ItemStack(IDS.item, 1);
      const oldDurability = item.getComponent("minecraft:durability");
      const newDurability = replacement.getComponent("minecraft:durability");
      if (oldDurability && newDurability && oldDurability.maxDurability > 0) {
        const worn = oldDurability.damage / oldDurability.maxDurability;
        newDurability.damage = Math.floor(worn * newDurability.maxDurability);
      }
      inventory.setItem(slot, replacement);
      migrated++;
    }
    if (migrated > 0) console.log(`[utils] migrated ${migrated} legacy jetpack item(s) for ${player.name}`);
  } catch {
    /* ignore */
  }
}

world.afterEvents.playerSpawn.subscribe((event) => {
  try {
    if (event.initialSpawn) migrateLegacyJetpack(event.player);
  } catch {
    /* ignore */
  }
});

// ---------------------------------------------------------------------------
// Engine switch. There is no chat event in this API version, so the toggle is
// a scriptevent:
//   /scriptevent jetpack:off            -> the player who ran it
//   /scriptevent jetpack:off Steve      -> one named player
//   (from the server console, no target)-> everyone online
// ---------------------------------------------------------------------------
system.afterEvents.scriptEventReceive.subscribe((event) => {
  try {
    if (!event.id?.startsWith("jetpack:")) return;
    const action = event.id.slice("jetpack:".length);
    if (!["on", "off", "toggle", "debug", "where"].includes(action)) return;

    if (action === "where") {
      for (const p of world.getAllPlayers()) {
        try {
          const loc = p.location;
          const line = `${p.name}: ${loc.x.toFixed(1)}, ${loc.y.toFixed(1)}, ${loc.z.toFixed(1)} @ ${p.dimension.id}`;
          console.log(`[utils] ${line}`);
          p.sendMessage(`\u00a7b${line}`);
        } catch {
          /* ignore */
        }
      }
      return;
    }

    if (action === "debug") {
      const who = (event.message || "").trim().toLowerCase();
      const all = world.getAllPlayers();
      const target =
        (who && all.find((p) => p.name.toLowerCase() === who)) ||
        (event.initiator?.typeId === "minecraft:player" ? event.initiator : undefined) ||
        all[0];
      if (!target) {
        console.warn("[jetpack] debug: no player online");
        return;
      }
      console.log(`[jetpack] debug ${target.name} ${debugInfo(target)}`);
      return;
    }

    const wanted = (event.message || "").trim().toLowerCase();
    const all = world.getAllPlayers();
    let targets = [];
    if (wanted) {
      const match = all.find((p) => p.name.toLowerCase() === wanted);
      if (!match) {
        console.warn(`[jetpack] no player named "${wanted}"`);
        return;
      }
      targets = [match];
    } else if (event.initiator?.typeId === "minecraft:player") {
      targets = [event.initiator];
    } else {
      targets = all; // console ran it: apply to everyone
    }

    for (const player of targets) {
      const next = action === "on" ? true : action === "off" ? false : !isEngineOn(player);
      setEngine(player, next);
      try {
        console.log(`[jetpack] engine ${next ? "on" : "off"} for ${player.name}`);
      } catch {
        /* ignore */
      }
    }
  } catch (err) {
    try {
      console.warn(`[jetpack] scriptevent failed: ${err}`);
    } catch {
      /* ignore */
    }
  }
});

// Proves at boot that the pack loaded and which flight model is active.
console.log("[jetpack] scripts loaded: impulse servo + steady effect fallback");

// The omnitool removes extra blocks with `setblock ... destroy`, which needs
// script commands to be allowed. Say so out loud at boot instead of failing
// silently the first time a player mines.
// Must wait for a tick: module top level runs in early execution, where world
// access is not allowed yet (subscriptions are, world.getDimension is not).
system.run(() => {
  try {
    const probe = world.getDimension("overworld").runCommand("time query gametime");
    console.log(`[omnitool] script commands ok (probe ${probe?.successCount})`);
  } catch (err) {
    console.warn(`[omnitool] script commands unavailable: ${err}`);
  }
});

// ---------------------------------------------------------------------------
// 1. Control loop: 10 Hz flight update + HUD for every equipped player.
// ---------------------------------------------------------------------------
let hudTick = 0;
system.runInterval(() => {
  hudTick++;
  const drawHud = hudTick % 4 === 0; // 5 Hz is plenty for an action bar
  for (const player of world.getAllPlayers()) {
    try {
      const info = tickFlight(player);
      // Tractor is its own tool now: a beam can be held whether or not the
      // jetpack is worn.
      const tow = tickTether(player);
      if (drawHud) renderHud(player, info, tow);
    } catch (err) {
      console.warn(`[jetpack] tick failed for ${player.name}: ${err}`);
    }
  }
}, CONFIG.tickInterval);

// ---------------------------------------------------------------------------
// 2. The jetpack cushions every landing, no slow_falling effect needed.
// ---------------------------------------------------------------------------
world.beforeEvents.entityHurt.subscribe((event) => {
  try {
    if (event.hurtEntity?.typeId !== "minecraft:player") return;
    if (event.damageSource?.cause !== EntityDamageCause.fall) return;
    if (!isWearingJetpack(event.hurtEntity)) return;
    event.cancel = true;
  } catch {
    /* ignore */
  }
});

// ---------------------------------------------------------------------------
// 2b/3. Tractor Beam tool: attack or use a mob to lock the beam on it; use the
// tool again (or attack with it in the air) to release - the towed mob hangs
// behind you where you cannot hit it.
// ---------------------------------------------------------------------------
function holdingTractor(player) {
  try {
    const eq = player.getComponent("minecraft:equippable");
    return eq?.getEquipment("Mainhand")?.typeId === IDS.tractorTool;
  } catch {
    return false;
  }
}

function releaseWithTool(player) {
  if (!holdingTractor(player)) return false;
  if (releaseTether(player)) {
    try {
      console.log(`[tractor] release by ${player.name}`);
    } catch {
      /* ignore */
    }
    try {
      player.onScreenDisplay.setActionBar("\u00a77Tractor beam released");
    } catch {
      /* ignore */
    }
    return true;
  }
  return false;
}

world.afterEvents.playerInteractWithEntity.subscribe((event) => {
  try {
    const player = event.player;
    const target = event.target ?? event.entity;
    if (!player || !target) return;
    if (target.typeId === "minecraft:player") return;
    if (!holdingTractor(player)) return;
    console.log(`[tractor] interactWithEntity ${player.name} -> ${target.typeId}`);
    grabOrRelease(player, target);
  } catch {
    /* ignore */
  }
});

// Attack (left click) on a mob fires the beam too; use is for releasing.
world.afterEvents.entityHitEntity.subscribe((event) => {
  try {
    const attacker = event.damagingEntity;
    const target = event.hitEntity;
    if (!attacker || !target) return;
    if (attacker.typeId !== "minecraft:player") return;
    if (target.typeId === "minecraft:player") return;
    if (!holdingTractor(attacker)) return;
    console.log(`[tractor] hitEntity ${attacker.name} -> ${target.typeId}`);
    grabOrRelease(attacker, target);
  } catch {
    /* ignore */
  }
});

// Use (or attack a block) with the tractor tool = release the current target.
world.afterEvents.itemUse.subscribe((event) => {
  try {
    if (!event.source || event.itemStack?.typeId !== IDS.tractorTool) return;
    releaseWithTool(event.source);
  } catch {
    /* ignore */
  }
});

world.afterEvents.playerInteractWithBlock.subscribe((event) => {
  try {
    if (!event.player || event.itemStack?.typeId !== IDS.tractorTool) return;
    releaseWithTool(event.player);
  } catch {
    /* ignore */
  }
});

world.afterEvents.entityHitBlock.subscribe((event) => {
  try {
    const player = event.damagingEntity;
    if (!player || player.typeId !== "minecraft:player") return;
    if (holdingTractor(player)) releaseWithTool(player);
  } catch {
    /* ignore */
  }
});

// ---------------------------------------------------------------------------
// 4. Cleanup so a towed mob is never left holding a dead owner reference.
// ---------------------------------------------------------------------------
world.afterEvents.entityDie.subscribe((event) => {
  try {
    if (event.deadEntity?.typeId === "minecraft:player") {
      // A dead player must not respawn still holding a fly permit.
      releaseEffects(event.deadEntity);
      releaseTether(event.deadEntity, true);
    }
  } catch {
    /* ignore */
  }
});

world.afterEvents.playerLeave.subscribe((event) => {
  try {
    // Record where they were, so "last position" survives the disconnect.
    const last = lastKnown(event.playerId);
    if (last) {
      console.log(
        `[utils] ${event.playerName} left at ${last.x}, ${last.y}, ${last.z} (${last.dimension})`,
      );
    }
    clearRuntime(event.playerId);
  } catch {
    /* ignore */
  }
});

// Amethyst finder (dev helper): /scriptevent utils:find_amethyst [radius]
// Scans a coarse 3D grid around the player for amethyst blocks and reports the
// two nearest clusters to the console. Geodes are ~10 blocks across, so a step
// of 3 rarely misses one, and it keeps the block lookups to a few hundred k.
// ---------------------------------------------------------------------------

const AMETHYST = new Set([
  "minecraft:amethyst_cluster",
  "minecraft:large_amethyst_bud",
  "minecraft:medium_amethyst_bud",
  "minecraft:small_amethyst_bud",
  "minecraft:budding_amethyst",
  "minecraft:amethyst_block",
]);

let scanning = false;

function findNear(player, radius) {
  const dimension = player.dimension;
  const origin = player.location;
  const found = new Map(); // rounded coords -> typeId
  const step = 3;

  for (let dx = -radius; dx <= radius; dx += step) {
    for (let dz = -radius; dz <= radius; dz += step) {
      for (let y = Math.max(-64, Math.floor(origin.y) - 70); y <= Math.min(64, Math.floor(origin.y) + 20); y += step) {
        let block;
        try {
          block = dimension.getBlock({ x: Math.floor(origin.x + dx), y, z: Math.floor(origin.z + dz) });
        } catch {
          continue;
        }
        if (!block || block.isAir) continue;
        if (!AMETHYST.has(block.typeId)) continue;
        const key = `${block.x},${y},${block.z}`;
        if (!found.has(key)) found.set(key, block.typeId);
      }
    }
  }

  const list = [...found.entries()].map(([key, type]) => {
    const [x, y, z] = key.split(",").map(Number);
    return { x, y, z, type, dist: Math.hypot(x - origin.x, y - origin.y, z - origin.z) };
  });
  list.sort((a, b) => a.dist - b.dist);
  return list.slice(0, 6);
}

function initLocate() {
  system.afterEvents.scriptEventReceive.subscribe((event) => {
    try {
      if (event.id !== "utils:find_amethyst") return;
      const message = (event.message || "").trim();
      const radius = Number(message) > 0 ? Math.min(Number(message), 250) : 96;
      const players = world.getAllPlayers();
      const target = event.initiator?.typeId === "minecraft:player" ? event.initiator : players[0];
      if (!target) {
        console.warn("[locate] no player online");
        return;
      }
      if (scanning) {
        console.warn("[locate] scan already running");
        return;
      }
      scanning = true;
      console.log(`[locate] scanning ${radius} blocks around ${target.name}...`);
      // yield first so the console reacts before the blocking scan
      system.runTimeout(() => {
        try {
          const hits = findNear(target, radius);
          if (hits.length === 0) {
            console.log(`[locate] nothing found within ${radius} blocks`);
          } else {
            for (const hit of hits.slice(0, 2)) {
              console.log(
                `[locate] amethyst at ${hit.x} ${hit.y} ${hit.z} (${hit.type.replace("minecraft:", "")}, ${hit.dist.toFixed(0)} blocks)`,
              );
            }
          }
        } catch (err) {
          console.warn(`[locate] scan failed: ${err}`);
        } finally {
          scanning = false;
        }
      }, 2);
    } catch (err) {
      try {
        console.warn(`[locate] handler failed: ${err}`);
      } catch {
        /* ignore */
      }
    }
  });
}


initLocate();

// ---------------------------------------------------------------------------
// World snapshot diff (automation helper, no LLM needed):
//   /scriptevent utils:snap save <name> <radius>   store the blocks around you
//   /scriptevent utils:snap diff <name> <radius>   compare now against that store
// Output is a +added / -removed / ~changed summary plus the first few samples in
// the server log, so a build can be verified as a plain assertion.
// ---------------------------------------------------------------------------
function scanRegion(dimension, centre, radius) {
  const map = {};
  const cx = Math.floor(centre.x);
  const cy = Math.floor(centre.y);
  const cz = Math.floor(centre.z);
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dy = -radius; dy <= radius; dy++) {
        const y = cy + dy;
        if (y < -64 || y > 320) continue;
        let block;
        try {
          block = dimension.getBlock({ x: cx + dx, y, z: cz + dz });
        } catch {
          continue;
        }
        if (!block || block.isAir) continue;
        map[`${cx + dx},${y},${cz + dz}`] = block.typeId;
      }
    }
  }
  return map;
}

function initSnap() {
  system.afterEvents.scriptEventReceive.subscribe((event) => {
    try {
      if (event.id !== "utils:snap") return;
      const parts = (event.message || "").trim().split(/\s+/);
      const action = parts[0];
      const name = parts[1] || "default";
      const radius = Math.max(1, Math.min(Number(parts[2]) > 0 ? Number(parts[2]) : 6, 10));
      const player =
        event.initiator?.typeId === "minecraft:player" ? event.initiator : world.getAllPlayers()[0];
      if (!player) {
        console.warn("[snap] no player online to anchor the region on");
        return;
      }
      const key = "ut_snap_" + name;
      system.runTimeout(() => {
        try {
          const now = scanRegion(player.dimension, player.location, radius);
          if (action === "save") {
            world.setDynamicProperty(key, JSON.stringify(now));
            console.log(`[snap] saved ${Object.keys(now).length} blocks as '${name}' (r=${radius})`);
            return;
          }
          if (action === "diff") {
            const raw = world.getDynamicProperty(key);
            if (typeof raw !== "string") {
              console.warn(`[snap] no snapshot named '${name}'`);
              return;
            }
            const before = JSON.parse(raw);
            let added = 0;
            let removed = 0;
            let changed = 0;
            const samples = [];
            for (const k in now) {
              if (!(k in before)) {
                added++;
                if (samples.length < 8) samples.push(`+ ${k} ${now[k]}`);
              } else if (before[k] !== now[k]) {
                changed++;
                if (samples.length < 8) samples.push(`~ ${k} ${before[k]} -> ${now[k]}`);
              }
            }
            for (const k in before) {
              if (!(k in now)) {
                removed++;
                if (samples.length < 8) samples.push(`- ${k} ${before[k]}`);
              }
            }
            console.log(`[snap] diff '${name}': +${added} -${removed} ~${changed}`);
            for (const line of samples) console.log(`[snap] ${line}`);
            return;
          }
          console.warn("[snap] usage: save <name> <radius> | diff <name> <radius>");
        } catch (err) {
          console.warn(`[snap] failed: ${err}`);
        }
      }, 1);
    } catch {
      /* ignore */
    }
  });
}

initSnap();

// Nearby-entity scan helper: /scriptevent utils:monsters [radius]
system.afterEvents.scriptEventReceive.subscribe((event) => {
  try {
    if (event.id !== "utils:monsters") return;
    const parts = (event.message || "").trim().split(/\s+/);
    const radius = Math.max(4, Math.min(Number(parts[0]) || 24, 64));
    const wanted = (parts[1] || "").toLowerCase();
    const all = world.getAllPlayers();
    const player =
      (wanted && all.find((p) => p.name.toLowerCase() === wanted)) ||
      (event.initiator?.typeId === "minecraft:player" ? event.initiator : all[0]);
    if (!player) {
      console.warn("[monsters] no player online");
      return;
    }
    const mobs = player.dimension.getEntities({ location: player.location, maxDistance: radius });
    let count = 0;
    for (const m of mobs) {
      if (m.typeId === "minecraft:player") continue;
      if (!/zombie|skeleton|spider|creeper|enderman|witch|slime|drowned|phantom|pillager|vindicator|ravager|husk|stray|blaze|ghast|magma|piglin|hoglin|wither|warden|vex|evoker|silverfish|endermite|breeze/i.test(m.typeId)) continue;
      count++;
      const d = Math.hypot(m.location.x - player.location.x, m.location.z - player.location.z);
      console.log(`[monsters] ${m.typeId} at ${Math.floor(m.location.x)},${Math.floor(m.location.y)},${Math.floor(m.location.z)} (${d.toFixed(1)}m)`);
    }
    console.log(`[monsters] ${count} entities within ${radius} of ${player.name} (${Math.floor(player.location.x)},${Math.floor(player.location.y)},${Math.floor(player.location.z)})`);
  } catch (err) {
    try {
      console.warn(`[monsters] failed: ${err}`);
    } catch {
      /* ignore */
    }
  }
});