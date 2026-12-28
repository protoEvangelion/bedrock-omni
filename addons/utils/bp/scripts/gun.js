import { EntityDamageCause, EquipmentSlot, system, world } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";

// ---------------------------------------------------------------------------
// Aether Rifle (was machine gun)
//
// Hitscan, server side: one shot per trigger pull raycasts along the player's
// view, damages what it finds (attributed to the shooter, so drops and kill
// credit are normal), and pushes the target. Because it is a hitscan, a visible
// tracer particle line is drawn from the muzzle to the impact point.
// ---------------------------------------------------------------------------

const bursts = new Map(); // playerId -> rounds still to fire
const lastPull = new Map(); // playerId -> tick of the last trigger pull

function gameMode(player) {
  try {
    return typeof player.getGameMode === "function" ? player.getGameMode() : player.gameMode;
  } catch {
    return "survival";
  }
}

function wear(player) {
  if (gameMode(player) === "creative") return;
  try {
    const equippable = player.getComponent("minecraft:equippable");
    if (!equippable) return;
    const held = equippable.getEquipment(EquipmentSlot.Mainhand);
    if (!held || held.typeId !== IDS.gun) return;
    const durability = held.getComponent("minecraft:durability");
    if (!durability) return;
    const next = durability.damage + CONFIG.gun.durabilityPerRound;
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

function muzzle(player) {
  try {
    const loc = player.getHeadLocation();
    const view = player.getViewDirection();
    player.dimension.spawnParticle("minecraft:basic_flame_particle", {
      x: loc.x + view.x * 0.7,
      y: loc.y + view.y * 0.7 - 0.1,
      z: loc.z + view.z * 0.7,
    });
  } catch {
    /* ignore */
  }
}

function fireRound(player) {
  const gun = CONFIG.gun;

  try {
    player.playSound("random.bow", { volume: 0.35, pitch: 1.9 });
  } catch {
    /* ignore */
  }

  let hitEntity;
  let hitPoint;
  let endPoint;
  try {
    const hits = player.getEntitiesFromViewDirection({ maxDistance: gun.range });
    for (const hit of hits) {
      const entity = hit.entity;
      if (!entity || entity.id === player.id) continue;
      if (entity.typeId === "minecraft:item" || entity.typeId === "minecraft:xp_orb") continue;
      hitEntity = entity;
      hitPoint = hit.hitLocation ?? entity.location;
      endPoint = hitPoint;
      break;
    }
  } catch {
    /* raycast failed, nothing to hit */
  }

  if (hitEntity) {
    try {
      hitEntity.applyDamage(gun.damagePerRound, {
        cause: EntityDamageCause.entityAttack,
        damagingEntity: player,
      });
    } catch {
      /* immune or gone */
    }
    try {
      const view = player.getViewDirection();
      hitEntity.applyKnockback({ x: view.x, z: view.z }, gun.knockback);
    } catch {
      /* ignore */
    }
    try {
      player.dimension.spawnParticle("minecraft:critical_hit_emitter", {
        x: hitPoint.x,
        y: hitPoint.y + 0.6,
        z: hitPoint.z,
      });
    } catch {
      /* ignore */
    }
  } else {
    // No entity: show where the round lands on the terrain.
    try {
      const blockHit = player.getBlockFromViewDirection({ maxDistance: gun.range });
      if (blockHit?.block) {
        endPoint = {
          x: blockHit.block.x + 0.5,
          y: blockHit.block.y + 0.55,
          z: blockHit.block.z + 0.5,
        };
        player.dimension.spawnParticle("minecraft:basic_crit_particle", {
          x: blockHit.block.x + 0.5,
          y: blockHit.block.y + 1.05,
          z: blockHit.block.z + 0.5,
        });
      }
    } catch {
      /* ignore */
    }
  }

  // Visible tracer: a quick line of particles from the muzzle to the impact.
  try {
    const start = player.getHeadLocation();
    const view = player.getViewDirection();
    const sx = start.x + view.x * 0.7;
    const sy = start.y + view.y * 0.7 - 0.1;
    const sz = start.z + view.z * 0.7;
    const end = endPoint ?? {
      x: sx + view.x * gun.range,
      y: sy + view.y * gun.range,
      z: sz + view.z * gun.range,
    };
    const steps = 16;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      player.dimension.spawnParticle("minecraft:critical_hit_emitter", {
        x: sx + (end.x - sx) * t,
        y: sy + (end.y - sy) * t,
        z: sz + (end.z - sz) * t,
      });
    }
  } catch {
    /* ignore */
  }

  wear(player);
}

function pullTrigger(player) {
  try {
    const tick = system.currentTick;
    if ((lastPull.get(player.id) ?? -999) + CONFIG.gun.cooldownTicks > tick) return;
    lastPull.set(player.id, tick);
    bursts.set(player.id, CONFIG.gun.roundsPerBurst);
    if (CONFIG.debugModeChanges) {
      try {
        console.log(`[gun] ${player.name} burst x${CONFIG.gun.roundsPerBurst}`);
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
}

export function initGun() {
  // Two triggers on purpose: `itemUse` does not fire for every custom item in
  // every build, while the block-interaction event is reliable (the omnitool
  // already depends on it). Either one starts the burst.
  world.afterEvents.itemUse.subscribe((event) => {
    try {
      if (!event.source || event.itemStack?.typeId !== IDS.gun) return;
      pullTrigger(event.source);
    } catch {
      /* ignore */
    }
  });

  world.afterEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      if (!event.player || event.itemStack?.typeId !== IDS.gun) return;
      pullTrigger(event.player);
    } catch {
      /* ignore */
    }
  });

  // Burst clock.
  system.runInterval(() => {
    if (bursts.size === 0) return;
    for (const [id, left] of [...bursts]) {
      const player = world.getAllPlayers().find((p) => p.id === id);
      if (!player || left <= 0) {
        bursts.delete(id);
        continue;
      }
      let held;
      try {
        held = player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand);
      } catch {
        held = undefined;
      }
      if (held?.typeId !== IDS.gun) {
        bursts.delete(id);
        continue;
      }
      try {
        fireRound(player);
      } catch (err) {
        console.warn(`[gun] round failed: ${err}`);
        bursts.delete(id);
        continue;
      }
      bursts.set(id, left - 1);
    }
  }, CONFIG.gun.ticksBetweenRounds);
}
