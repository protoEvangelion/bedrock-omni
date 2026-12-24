import { system, world } from "@minecraft/server";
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

      // A real chest sits here now: open it, drop trash in, and it is emptied on
      // the next sweep. That is how "put items in the trash can" works.
      if (block.typeId === "minecraft:chest") {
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
      const block = event.block;
      track(block);
      // "Trash it now": using the chest deletes one item from the hand. The block
      // keeps its own purple look instead of turning into a vanilla chest.
      if (block?.typeId === IDS.voidChest && event.player) {
        const equippable = event.player.getComponent("minecraft:equippable");
        const held = equippable?.getEquipment("Mainhand");
        if (held && held.typeId !== IDS.voidChest) {
          if (held.amount > 1) {
            held.amount -= 1;
            equippable.setEquipment("Mainhand", held);
          } else {
            equippable.setEquipment("Mainhand");
          }
          try {
            event.player.playSound("random.pop", { volume: 0.5, pitch: 1.4 });
          } catch {
            /* ignore */
          }
        }
      }
    } catch {
      /* ignore */
    }
  });

  system.runInterval(sweep, POLL_TICKS);
}
