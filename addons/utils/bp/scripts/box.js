import { EquipmentSlot, world } from "@minecraft/server";
import { IDS } from "./config.js";
import { openBoxMenu } from "./uitest.js";

// ---------------------------------------------------------------------------
// Storage Box (step one): the item exists and its menu opens. No storage logic
// yet - the menu is the server-ui test form so we can confirm forms, icons and
// modals work on the console.
//
// Triggers while holding the box:
//   - attack (left click on a block) or use a block -> menu
//   - use in the air -> menu
// ---------------------------------------------------------------------------

function holdingBox(player) {
  try {
    const eq = player.getComponent("minecraft:equippable");
    return eq?.getEquipment(EquipmentSlot.Mainhand)?.typeId === IDS.box;
  } catch {
    return false;
  }
}

export function initBox() {
  // Never let the box break blocks: left click is "open menu".
  world.beforeEvents.playerBreakBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player) return;
      if (event.itemStack?.typeId !== IDS.box && !holdingBox(player)) return;
      event.cancel = true;
    } catch {
      /* ignore */
    }
  });

  const trigger = (player) => {
    if (!player) return;
    try {
      console.log(`[box] ${player.name} opened the box menu`);
    } catch {
      /* ignore */
    }
    openBoxMenu(player);
  };

  world.afterEvents.entityHitBlock.subscribe((event) => {
    try {
      const player = event.damagingEntity;
      if (!player || player.typeId !== "minecraft:player") return;
      if (!holdingBox(player)) return;
      trigger(player);
    } catch {
      /* ignore */
    }
  });

  world.afterEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player) return;
      if (event.itemStack?.typeId !== IDS.box && !holdingBox(player)) return;
      trigger(player);
    } catch {
      /* ignore */
    }
  });

  world.afterEvents.itemUse.subscribe((event) => {
    try {
      const player = event.source;
      if (!player || event.itemStack?.typeId !== IDS.box) return;
      trigger(player);
    } catch {
      /* ignore */
    }
  });
}
