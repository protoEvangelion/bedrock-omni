import { EntityDamageCause, EquipmentSlot, system, world } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";

// ---------------------------------------------------------------------------
// Gilded Nether Helmet: worn on the head it keeps Fire Resistance (lava, fire,
// magma) and piglins, piglin brutes and zombified piglins cannot hurt you.
// ---------------------------------------------------------------------------

function wearingHelmet(player) {
  try {
    const equippable = player.getComponent("minecraft:equippable");
    if (!equippable) return false;
    return equippable.getEquipment(EquipmentSlot.Head)?.typeId === IDS.netherHelmet;
  } catch {
    return false;
  }
}

function tickHelmet() {
  for (const player of world.getAllPlayers()) {
    try {
      if (!wearingHelmet(player)) continue;
      const existing = player.getEffect("fire_resistance");
      if (!existing || existing.duration < CONFIG.netherHelmet.refreshBelowTicks) {
        player.addEffect("fire_resistance", CONFIG.netherHelmet.durationTicks, {
          amplifier: 0,
          showParticles: false,
          showIcon: true,
        });
      }
    } catch {
      /* ignore */
    }
  }
}

const PIGLINS = new Set(["minecraft:piglin", "minecraft:piglin_brute", "minecraft:zombified_piglin", "minecraft:enderman"]);

export function initNetherHelmet() {
  system.runInterval(tickHelmet, CONFIG.netherHelmet.checkTicks);

  world.beforeEvents.entityHurt.subscribe((event) => {
    try {
      const victim = event.hurtEntity;
      if (!victim || victim.typeId !== "minecraft:player") return;
      const source = event.damageSource;
      const attacker = source?.damagingEntity;
      if (!attacker) return;
      if (source.cause !== EntityDamageCause.entityAttack && source.cause !== EntityDamageCause.projectile) return;
      if (!PIGLINS.has(attacker.typeId)) return;
      if (!wearingHelmet(victim)) return;
      event.cancel = true;
    } catch {
      /* ignore */
    }
  });
}
