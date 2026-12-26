import { EquipmentSlot, system, world } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";

// ---------------------------------------------------------------------------
// Chunk Minion (Chunk Loader)
//
// Bedrock keeps chunks loaded for players only. The official way to keep an area
// loaded and ticking with nobody nearby is a TICKING AREA. This item places one
// with /tickingarea add circle <pos> <radius> <name>; sneak + use removes the
// nearest one it placed. Areas persist across restarts (BDS saves them), and
// BDS allows up to persistent-ticking-area-max-count (10) / max-chunks (100).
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

function place(player, block) {
  const list = load();
  const name = `minion${list.length + 1}-${Math.floor(Math.random() * 900 + 100)}`;
  try {
    const res = player.dimension.runCommand(
      `tickingarea add circle ${block.x + 0.5} ${block.y} ${block.z + 0.5} ${CONFIG.chunkLoader.radiusChunks} ${name}`,
    );
    if ((res?.successCount ?? 0) > 0) {
      list.push({ name, x: block.x, y: block.y, z: block.z, d: player.dimension.id });
      save(list);
      player.sendMessage(`\u00a7aChunk Minion deployed: area "${name}" (${CONFIG.chunkLoader.radiusChunks} chunk radius) - stays loaded with nobody nearby`);
      console.log(`[chunkloader] ${player.name} added ticking area ${name} at ${block.x},${block.y},${block.z}`);
    } else {
      player.sendMessage("\u00a7cTicking area refused (limit reached?)");
    }
  } catch (err) {
    try {
      console.warn(`[chunkloader] add failed: ${err}`);
    } catch {
      /* ignore */
    }
  }
}

function removeNearest(player) {
  const list = load();
  if (list.length === 0) {
    player.sendMessage("\u00a77No chunk minions to remove");
    return;
  }
  let best = 0;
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
  const m = list[best];
  try {
    player.dimension.runCommand(`tickingarea remove ${m.name}`);
  } catch {
    /* ignore */
  }
  list.splice(best, 1);
  save(list);
  player.sendMessage(`\u00a77Chunk Minion "${m.name}" recalled`);
  console.log(`[chunkloader] ${player.name} removed ticking area ${m.name}`);
}

export function initChunkLoader() {
  const onUse = (player, block) => {
    if (!block) return;
    if (player.isSneaking) removeNearest(player);
    else place(player, block);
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
      const hit = player.getBlockFromViewDirection({ maxDistance: 12 })?.block;
      if (hit) onUse(player, hit);
    } catch {
      /* ignore */
    }
  });
}
