import { EquipmentSlot, system, world } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";

// ---------------------------------------------------------------------------
// Lava-Proof Boots: while worn in the feet slot the player keeps Fire
// Resistance, so lava, fire and magma blocks do nothing. Refreshed well before
// it expires so the HUD icon does not blink.
// ---------------------------------------------------------------------------

function wearingBoots(player) {
  try {
    const equippable = player.getComponent("minecraft:equippable");
    if (!equippable) return false;
    return equippable.getEquipment(EquipmentSlot.Feet)?.typeId === IDS.lavaBoots;
  } catch {
    return false;
  }
}

function tickBoots() {
  for (const player of world.getAllPlayers()) {
    try {
      if (!wearingBoots(player)) continue;
      const existing = player.getEffect("fire_resistance");
      if (!existing || existing.duration < CONFIG.lavaBoots.refreshBelowTicks) {
        player.addEffect("fire_resistance", CONFIG.lavaBoots.durationTicks, {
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

export function initLavaBoots() {
  system.runInterval(tickBoots, CONFIG.lavaBoots.checkTicks);
}
