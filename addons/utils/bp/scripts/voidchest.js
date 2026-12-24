import { system, world } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { IDS } from "./config.js";

// ---------------------------------------------------------------------------
// Void Chest
//
// Custom BLOCKS cannot have storage in this build: `minecraft:inventory` is an
// entity component, and adding it to a block JSON gives
//   "components | minecraft:inventory | child 'minecraft:inventory' not valid here"
// so a real container block is off the table. This is a trash can instead: any
// dropped item that lands on the chest is destroyed, with a puff and a pop.
//
// Chest positions are remembered in a world dynamic property, so a restart does
// not forget them, and the sweep only runs over known chests (cheap).
// ---------------------------------------------------------------------------

const STORE = "ut_voidchests";
const POLL_TICKS = 5; // 4x/second
const REACH = 1.4; // blocks from the chest centre

const tracked = new Map();
const keyOf = (dimId, x, y, z) => `${dimId}|${x},${y},${z}`;

function load() {
  try {
    const raw = world.getDynamicProperty(STORE);
    if (typeof raw !== "string" || !raw) return;
    for (const entry of JSON.parse(raw)) {
      if (entry && typeof entry.x === "number") {
        tracked.set(keyOf(entry.d, entry.x, entry.y, entry.z), entry);
      }
    }
    if (tracked.size) console.log(`[voidchest] restored ${tracked.size} chest(s)`);
  } catch {
    /* corrupt property: start clean */
  }
}

function save() {
  try {
    world.setDynamicProperty(STORE, JSON.stringify([...tracked.values()]));
  } catch {
    /* ignore */
  }
}

function track(block) {
  try {
    if (!block || block.typeId !== IDS.voidChest) return;
    const entry = { d: block.dimension.id, x: block.x, y: block.y, z: block.z };
    const k = keyOf(entry.d, entry.x, entry.y, entry.z);
    if (tracked.has(k)) return;
    tracked.set(k, entry);
    save();
    console.log(`[voidchest] registered chest at ${entry.x},${entry.y},${entry.z}`);
  } catch {
    /* ignore */
  }
}

function sweep() {
  if (tracked.size === 0) return;
  let dirty = false;
  for (const [k, entry] of tracked) {
    try {
      const dimension = world.getDimension(entry.d);
      const block = dimension.getBlock({ x: entry.x, y: entry.y, z: entry.z });
      if (!block || (block.typeId !== IDS.voidChest && block.typeId !== "minecraft:chest")) {
        tracked.delete(k);
        dirty = true;
        continue;
      }

      // The chest has a real container now (block inventory on the custom block,
      // or a vanilla chest placed by older versions). Empty it every sweep: open
      // it, drop trash in, close it, and it is gone a quarter second later.
      try {
        const container = block.getComponent("minecraft:inventory")?.container;
        if (container) {
          let emptied = 0;
          for (let slot = 0; slot < container.size; slot++) {
            if (container.getItem(slot)) {
              container.setItem(slot, undefined);
              emptied++;
            }
          }
          if (emptied > 0) {
            try {
              dimension.spawnParticle("minecraft:end_chest_ambient", {
                x: entry.x + 0.5,
                y: entry.y + 1.1,
                z: entry.z + 0.5,
              });
              dimension.playSound("random.pop", { x: entry.x + 0.5, y: entry.y + 0.5, z: entry.z + 0.5 }, { volume: 0.4, pitch: 0.7 });
            } catch {
              /* ignore */
            }
          }
        }
      } catch {
        /* ignore */
      }

      const centre = { x: entry.x + 0.5, y: entry.y + 0.75, z: entry.z + 0.5 };
      let items = [];
      try {
        items = dimension.getEntities({ location: centre, maxDistance: REACH, type: "minecraft:item" });
      } catch {
        /* chunk unloaded */
        continue;
      }

      let eaten = 0;
      for (const item of items) {
        try {
          item.remove();
          eaten++;
        } catch {
          /* already gone */
        }
      }

      if (eaten > 0) {
        try {
          dimension.spawnParticle("minecraft:end_chest_ambient", {
            x: centre.x,
            y: entry.y + 1.1,
            z: centre.z,
          });
        } catch {
          /* particle not available */
        }
        try {
          dimension.playSound("random.pop", centre, { volume: 0.4, pitch: 0.7 });
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* keep it tracked and try again next tick */
    }
  }
  if (dirty) save();
}

// ---------------------------------------------------------------------------
// Menu (server-ui)
//
// The purple block cannot own a container in this build, so "opening" it shows
// a form instead: the closest thing to a chest screen that a custom block can
// have here. Two actions and a close.
// ---------------------------------------------------------------------------

function trashHeld(player) {
  try {
    const equippable = player.getComponent("minecraft:equippable");
    const held = equippable?.getEquipment("Mainhand");
    if (!held || held.typeId === IDS.voidChest) return 0;
    const count = held.amount;
    equippable.setEquipment("Mainhand");
    player.playSound("random.pop", { volume: 0.6, pitch: 0.8 });
    return count;
  } catch {
    return 0;
  }
}

function vacuumNearby(player, radius) {
  let eaten = 0;
  try {
    const items = player.dimension.getEntities({
      location: player.location,
      maxDistance: radius,
      type: "minecraft:item",
    });
    for (const item of items) {
      try {
        item.remove();
        eaten++;
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
  if (eaten > 0) {
    try {
      player.playSound("random.pop", { volume: 0.6, pitch: 0.6 });
      player.dimension.spawnParticle("minecraft:end_chest_ambient", player.location);
    } catch {
      /* ignore */
    }
  }
  return eaten;
}

async function openMenu(player) {
  try {
    const form = new ActionFormData()
      .title("Void Chest")
      .body("Trash can - nothing that goes in comes back.")
      .button("Trash the stack in my hand")
      .button("Vacuum dropped items nearby")
      .button("Close");
    const result = await form.show(player);
    if (result.canceled || result.selection === 2) return;
    if (result.selection === 0) {
      const n = trashHeld(player);
      if (n === 0) {
        try {
          player.onScreenDisplay.setActionBar("\u00a7cNothing to trash in hand");
        } catch {
          /* ignore */
        }
      }
    } else if (result.selection === 1) {
      vacuumNearby(player, 8);
    }
  } catch (err) {
    try {
      console.warn(`[voidchest] menu failed: ${err}`);
    } catch {
      /* ignore */
    }
  }
}

export function initVoidChest() {
  load();

  // Placement is the reliable hook; interaction is a free extra in case a chest
  // was placed by other means (structure, /setblock).
  world.afterEvents.playerPlaceBlock.subscribe((event) => {
    try {
      const block = event.block;
      if (!block) return;
      track(block);
    } catch {
      /* ignore */
    }
  });

  world.afterEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      track(event.block);
      if (event.block?.typeId === IDS.voidChest && event.player) {
        void openMenu(event.player);
      }
    } catch {
      /* ignore */
    }
  });

  system.runInterval(sweep, POLL_TICKS);
}
