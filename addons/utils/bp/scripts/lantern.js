import { EquipmentSlot, system, world } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";

// ---------------------------------------------------------------------------
// Miner's Lantern
//
// A hand lantern: while it sits in either hand the player keeps night vision,
// refreshed so it lapses a couple of seconds after you put it away. No block
// placement, no light engine hacks - vanilla night vision is what makes caves
// readable and it works for every client on a dedicated server.
// ---------------------------------------------------------------------------

function holdingLantern(player) {
  try {
    const equippable = player.getComponent("minecraft:equippable");
    if (!equippable) return false;
    const main = equippable.getEquipment(EquipmentSlot.Mainhand);
    if (main?.typeId === IDS.lantern) return true;
    const off = equippable.getEquipment(EquipmentSlot.Offhand);
    if (off?.typeId === IDS.lantern) return true;
    // The worn backpack carries the light too (like the lantern, no icon shown).
    return equippable.getEquipment(EquipmentSlot.Chest)?.typeId === IDS.backpack;
  } catch {
    return false;
  }
}

function tickLanterns() {
  for (const player of world.getAllPlayers()) {
    try {
      if (holdingLantern(player)) {
        const existing = player.getEffect("night_vision");
        if (!existing || existing.duration < CONFIG.lantern.refreshBelowTicks) {
          const worn = player
            .getComponent("minecraft:equippable")
            ?.getEquipment(EquipmentSlot.Chest)?.typeId === IDS.backpack;
          player.addEffect("night_vision", CONFIG.lantern.durationTicks, {
            amplifier: 0,
            showParticles: false,
            showIcon: !worn,
          });
        }
      }
    } catch {
      /* ignore */
    }
  }
}

export function initLantern() {
  system.runInterval(tickLanterns, CONFIG.lantern.checkTicks);
}
