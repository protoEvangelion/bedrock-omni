import { EquipmentSlot, system, world } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";

// ---------------------------------------------------------------------------
// Chunk Minion (Chunk Loader)
//
// Use the item on a block: a little minion robot spawns on the block AND a
// Bedrock ticking area is created around it, so the chunks stay loaded and
// ticking with nobody nearby (we need that for the wool farm).
//   - Attack / use the minion: recalls it (removes the ticking area) and gives
//     the item back.
//   - Sneak + use the item: recalls the nearest minion you placed.
// Areas persist across restarts; BDS allows 10 areas / 100 chunks.
// ---------------------------------------------------------------------------

const STORE = "ut_minions";

function load() {
  try {
    const raw = world.getDynamicProperty(STORE);
    if (typeof raw !== "string" || !raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function save(list) {
  try {
    world.setDynamicProperty(STORE, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

function holding(player) {
  try {
    const eq = player.getComponent("minecraft:equippable");
    return eq?.getEquipment(EquipmentSlot.Mainhand)?.typeId === IDS.chunkLoader;
  } catch {
    return false;
  }
}

function consumeItem(player) {
  try {
    const eq = player.getComponent("minecraft:equippable");
    if (!eq) return;
    const item = eq.getEquipment(EquipmentSlot.Mainhand);
    if (!item || item.typeId !== IDS.chunkLoader) return;
    if (item.amount > 1) {
      item.amount -= 1;
      eq.setEquipment(EquipmentSlot.Mainhand, item);
    } else {
      eq.setEquipment(EquipmentSlot.Mainhand);
    }
  } catch {
    /* ignore */
  }
}

// Places a minion + ticking area. Returns true when a new one was created.
function place(player, block) {
  const list = load();
  // No duplicates: if a minion is already this close, don't create another area.
  const near = list.find((m) => Math.hypot(m.x - block.x, m.z - block.z) < 12);
  if (near) {
    player.sendMessage(`\u00a77A Chunk Minion (${near.name}) is already here - not duplicated`);
    return false;
  }
  const name = `minion${list.length + 1}-${Math.floor(Math.random() * 900 + 100)}`;
  let entity;
  try {
    entity = player.dimension.spawnEntity("utils:chunkminion", {
      x: block.x + 0.5,
      y: block.y + 1,
      z: block.z + 0.5,
    });
  } catch (err) {
    try {
      console.warn(`[chunkloader] spawn failed: ${err}`);
    } catch {
      /* ignore */
    }
    return false;
  }
  try {
    const res = player.dimension.runCommand(
      `tickingarea add circle ${block.x + 0.5} ${block.y + 1} ${block.z + 0.5} ${CONFIG.chunkLoader.radiusChunks} ${name}`,
    );
    if ((res?.successCount ?? 0) > 0) {
      list.push({ name, entityId: entity.id, x: block.x, y: block.y, z: block.z, d: player.dimension.id });
      save(list);
      player.sendMessage(
        `\u00a7aChunk Minion placed - area "${name}" (${CONFIG.chunkLoader.radiusChunks} chunk radius). Attack the minion to recall it`,
      );
      console.log(`[chunkloader] ${player.name} placed ${name} at ${block.x},${block.y},${block.z}`);
      return true;
    }
    try {
      entity.remove();
    } catch {
      /* ignore */
    }
    player.sendMessage("\u00a7cTicking area refused (limit reached?)");
    return false;
  } catch (err) {
    try {
      console.warn(`[chunkloader] add failed: ${err}`);
      entity.remove();
    } catch {
      /* ignore */
    }
    return false;
  }
}

function recallByEntityId(entityId, playerName) {
  const list = load();
  const idx = list.findIndex((m) => m.entityId === entityId);
  if (idx < 0) return false;
  const m = list[idx];
  try {
    world.getDimension(m.d).runCommand(`tickingarea remove ${m.name}`);
  } catch {
    /* ignore */
  }
  list.splice(idx, 1);
  save(list);
  console.log(`[chunkloader] recalled ${m.name}${playerName ? ` (${playerName})` : ""}`);
  return true;
}

function removeNearest(player) {
  const list = load();
  if (list.length === 0) {
    player.sendMessage("\u00a77No chunk minions to recall");
    return;
  }
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (m.d !== player.dimension.id) continue;
    const d = Math.hypot(m.x - player.location.x, m.z - player.location.z);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  if (best < 0) {
    player.sendMessage("\u00a77No chunk minions in this dimension");
    return;
  }
  const m = list[best];
  try {
    world.getDimension(m.d).runCommand(`tickingarea remove ${m.name}`);
    const ent = world.getEntity(m.entityId);
    if (ent) ent.remove();
  } catch {
    /* ignore */
  }
  list.splice(best, 1);
  save(list);
  player.sendMessage(`\u00a77Chunk Minion "${m.name}" recalled`);
  try {
    player.dimension.runCommand(`give "${player.name}" utils:chunkloader 1`);
  } catch {
    /* ignore */
  }
}

// Old version (v2.17.0) created ticking areas without a visible minion. Adopt
// those entries: spawn the robot at the stored spot and link it, so nothing is
// duplicated when the player places a new one.
function adoptLegacy() {
  const list = load();
  let changed = false;
  for (const m of list) {
    if (m.entityId) continue;
    try {
      const dim = world.getDimension(m.d || "minecraft:overworld");
      const ent = dim.spawnEntity("utils:chunkminion", { x: m.x + 0.5, y: m.y + 1, z: m.z + 0.5 });
      m.entityId = ent.id;
      changed = true;
      console.log(`[chunkloader] adopted legacy area ${m.name} with visible minion at ${m.x},${m.y},${m.z}`);
    } catch (err) {
      console.warn(`[chunkloader] adopt failed for ${m.name}: ${err}`);
    }
  }
  if (changed) save(list);
}

export function initChunkLoader() {
  system.runTimeout(() => {
    try {
      adoptLegacy();
    } catch {
      /* ignore */
    }
  }, 20);

  const onUse = (player, block) => {
    if (!block) return;
    if (player.isSneaking) {
      removeNearest(player);
      return;
    }
    if (place(player, block)) consumeItem(player);
  };

  world.afterEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player || !event.block) return;
      if (event.itemStack?.typeId !== IDS.chunkLoader && !holding(player)) return;
      onUse(player, event.block);
    } catch {
      /* ignore */
    }
  });

  world.afterEvents.itemUse.subscribe((event) => {
    try {
      const player = event.source;
      if (!player || event.itemStack?.typeId !== IDS.chunkLoader) return;
      if (player.isSneaking) {
        removeNearest(player);
        return;
      }
      const hit = player.getBlockFromViewDirection({ maxDistance: 12 })?.block;
      if (hit) onUse(player, hit);
    } catch {
      /* ignore */
    }
  });

  // Attack / use the minion entity = recall it and refund the item.
  const recallFromEntity = (player, entity) => {
    if (!player || !entity || entity.typeId !== "utils:chunkminion") return;
    if (recallByEntityId(entity.id, player.name)) {
      try {
        entity.remove();
        player.dimension.runCommand(`give "${player.name}" utils:chunkloader 1`);
        player.sendMessage("\u00a77Chunk Minion recalled - ticking area removed");
      } catch {
        /* ignore */
      }
    }
  };

  world.afterEvents.entityHitEntity.subscribe((event) => {
    try {
      const attacker = event.damagingEntity;
      if (attacker?.typeId !== "minecraft:player") return;
      recallFromEntity(attacker, event.hitEntity);
    } catch {
      /* ignore */
    }
  });

  world.afterEvents.playerInteractWithEntity.subscribe((event) => {
    try {
      recallFromEntity(event.player, event.target ?? event.entity);
    } catch {
      /* ignore */
    }
  });

  // If the minion is killed or despawned, drop its ticking area too.
  world.afterEvents.entityDie.subscribe((event) => {
    try {
      const dead = event.deadEntity;
      if (dead?.typeId === "utils:chunkminion") recallByEntityId(dead.id);
    } catch {
      /* ignore */
    }
  });
}
