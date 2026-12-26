import { world } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";
import { tetherDecision } from "./physics.js";

const S = "\u00a7";

let tetherTick = 0;

function prettyName(entity) {
  if (entity.nameTag) return entity.nameTag;
  const raw = entity.typeId.includes(":") ? entity.typeId.split(":")[1] : entity.typeId;
  return raw
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function getTetheredId(player) {
  try {
    const id = player.getDynamicProperty(IDS.tetherProp);
    return typeof id === "string" ? id : undefined;
  } catch {
    return undefined;
  }
}

function resolve(entityId) {
  try {
    const entity = world.getEntity(entityId);
    return entity && entity.isValid ? entity : undefined;
  } catch {
    return undefined;
  }
}

export function releaseTether(player, silent = false) {
  const id = getTetheredId(player);
  if (!id) return false;
  try {
    player.setDynamicProperty(IDS.tetherProp, undefined);
  } catch {
    /* ignore */
  }
  const mob = resolve(id);
  if (mob) {
    try {
      mob.setDynamicProperty(IDS.ownerProp, undefined);
    } catch {
      /* ignore */
    }
    try {
      if (!silent) player.playSound("beacon.deactivate", { volume: 0.6, pitch: 1.4 });
    } catch {
      /* ignore */
    }
  }
  return true;
}

export function attachTether(player, entity) {
  try {
    if (entity.typeId === "minecraft:player") return false;
    if (entity.dimension.id !== player.dimension.id) return false;
    // Mobs only: living things carry a health component. That skips minecarts,
    // boats, dropped items, arrows, xp orbs and armour stands.
    let living = false;
    try {
      living = !!entity.getComponent("minecraft:health");
    } catch {
      living = false;
    }
    if (!living) return false;
    player.setDynamicProperty(IDS.tetherProp, entity.id);
    entity.setDynamicProperty(IDS.ownerProp, player.id);
    player.playSound("beacon.activate", { volume: 0.7, pitch: 1.6 });
    player.onScreenDisplay.setActionBar(`${S}dTractor locked: ${S}f${prettyName(entity)}${S}r`);
    return true;
  } catch {
    return false;
  }
}

export function grabOrRelease(player, entity) {
  const current = getTetheredId(player);
  if (current && current === entity.id) {
    const name = prettyName(entity);
    releaseTether(player);
    player.onScreenDisplay.setActionBar(`${S}7Released ${S}f${name}`);
    return;
  }
  if (current) releaseTether(player, true);
  attachTether(player, entity);
}

/**
 * Keeps the towed mob flying behind the player. Returns HUD data.
 */
export function tickTether(player) {
  const id = getTetheredId(player);
  if (!id) return undefined;

  const mob = resolve(id);
  if (!mob) {
    try {
      player.setDynamicProperty(IDS.tetherProp, undefined);
    } catch {
      /* ignore */
    }
    return undefined;
  }

  let decision;
  try {
    decision = tetherDecision(player.location, player.getViewDirection(), mob.location, CONFIG);
  } catch {
    return undefined;
  }

  if (decision.shouldRelease) {
    releaseTether(player);
    player.onScreenDisplay.setActionBar(`${S}cTractor lost the target`);
    return undefined;
  }

  if (decision.shouldMove) {
    try {
      mob.teleport(decision.anchor, { dimension: player.dimension });
    } catch {
      /* chunk not loaded / entity busy this tick */
    }
  }

  // Beam visuals between the player's shoulders and the mob, throttled.
  tetherTick++;
  if (tetherTick % CONFIG.tether.particleInterval === 0) {
    try {
      const from = { x: player.location.x, y: player.location.y + 1.2, z: player.location.z };
      for (let i = 1; i <= 3; i++) {
        const t = i / 4;
        player.dimension.spawnParticle(IDS.tetherParticle, {
          x: from.x + (mob.location.x - from.x) * t,
          y: from.y + (mob.location.y + 0.4 - from.y) * t,
          z: from.z + (mob.location.z - from.z) * t,
        });
      }
    } catch {
      /* ignore */
    }
  }

  return { name: prettyName(mob), distance: decision.leash };
}
