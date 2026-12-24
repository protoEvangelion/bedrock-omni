import { EquipmentSlot, system, world } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";

// ---------------------------------------------------------------------------
// Void Trash Can (container entity)
//
// Custom blocks cannot hold a container in this build, but entities can, and an
// entity with `minecraft:inventory` opens the normal chest screen when tapped.
// So the item spawns a trash can entity with a 27 slot inventory and this script
// empties it every sweep: put anything in, close the screen, it is gone.
// ---------------------------------------------------------------------------

function consumeItem(player, typeId) {
  try {
    const gamemode = typeof player.getGameMode === "function" ? player.getGameMode() : player.gameMode;
    if (gamemode === "creative") return;
    const equippable = player.getComponent("minecraft:equippable");
    if (!equippable) return;
    const item = equippable.getEquipment(EquipmentSlot.Mainhand);
    if (!item || item.typeId !== typeId) return;
    if (item.amount > 1) {
      item.amount -= 1;
      equippable.setEquipment(EquipmentSlot.Mainhand, item);
    } else {
      equippable.setEquipment(EquipmentSlot.Mainhand);
    }
  } catch {
    /* ignore */
  }
}

function isHoldingCan(player) {
  try {
    const equippable = player.getComponent("minecraft:equippable");
    return equippable?.getEquipment(EquipmentSlot.Mainhand)?.typeId === IDS.trashcanItem;
  } catch {
    return false;
  }
}

function placeCan(dimension, loc) {
  try {
    dimension.spawnEntity(IDS.trashcanEntity, loc);
    return true;
  } catch (err) {
    try {
      console.warn(`[trashcan] spawn failed: ${err}`);
    } catch {
      /* ignore */
    }
    return false;
  }
}

export function initTrashCan() {
  const onUse = (event) => {
    try {
      const player = event.player;
      if (!player) return;
      // clients differ in whether itemStack is on the event; check the hand too
      if (event.itemStack?.typeId !== IDS.trashcanItem && !isHoldingCan(player)) return;
      const block = event.block;
      if (!block) return;
      const loc = { x: block.x + 0.5, y: block.y + 1, z: block.z + 0.5 };
      if (!placeCan(block.dimension, loc)) return;
      consumeItem(player, IDS.trashcanItem);
      try {
        console.log(`[trashcan] ${player.name} placed a trash can at ${Math.floor(loc.x)},${loc.y},${Math.floor(loc.z)}`);
      } catch {
        /* ignore */
      }
    } catch (err) {
      try {
        console.warn(`[trashcan] use failed: ${err}`);
      } catch {
        /* ignore */
      }
    }
  };

  world.afterEvents.playerInteractWithBlock.subscribe(onUse);

  // Fallback for using the item in the air: place on the block you look at.
  world.afterEvents.itemUse.subscribe((event) => {
    try {
      const player = event.source;
      if (!player || event.itemStack?.typeId !== IDS.trashcanItem) return;
      const hit = player.getBlockFromViewDirection({ maxDistance: 12 })?.block;
      if (!hit) {
        console.warn(`[trashcan] ${player.name} used the item but no block is in view`);
        return;
      }
      const loc = { x: hit.x + 0.5, y: hit.y + 1, z: hit.z + 0.5 };
      if (!placeCan(player.dimension, loc)) return;
      consumeItem(player, IDS.trashcanItem);
    } catch (err) {
      try {
        console.warn(`[trashcan] item use failed: ${err}`);
      } catch {
        /* ignore */
      }
    }
  });

  system.runInterval(() => {
    let entities = [];
    try {
      entities = world.getDimension("overworld").getEntities({ type: IDS.trashcanEntity });
    } catch {
      return;
    }
    for (const entity of entities) {
      try {
        const container = entity.getComponent("minecraft:inventory")?.container;
        if (!container) continue;
        let emptied = 0;
        for (let slot = 0; slot < container.size; slot++) {
          if (container.getItem(slot)) {
            container.setItem(slot, undefined);
            emptied++;
          }
        }
        if (emptied > 0) {
          try {
            entity.dimension.spawnParticle("minecraft:end_chest_ambient", {
              x: entity.location.x,
              y: entity.location.y + 1.1,
              z: entity.location.z,
            });
            entity.dimension.playSound("random.pop", entity.location, { volume: 0.4, pitch: 0.7 });
          } catch {
            /* ignore */
          }
        }
      } catch {
        /* ignore */
      }
    }
  }, CONFIG.trashcan.pollTicks);
}
