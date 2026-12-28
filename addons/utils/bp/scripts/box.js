import { EquipmentSlot, ItemStack, system, world } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";
import { CONFIG, IDS } from "./config.js";
import { applyPickup, defaultConfig, groupTotals, presetLabel, prettyId } from "./boxdata.js";

// ---------------------------------------------------------------------------
// Storage Box
//
// Storage is a real container entity (utils:boxstore, 54 slots) so the stacks
// are shown in the vanilla chest screen (grid, icons, drag out) - not a list.
//   - Use / attack with the Storage Box item: summons the chest right in front
//     of you. Tap the chest to open the real inventory UI.
//   - Everything you pick up is routed by the rules (collector on/off, ignore
//     list, per-item max, delete-if-unmatched) and merged/stacked/sorted into
//     the chest.
//   - The item's menu (server-ui) edits those rules and the groups.
// ---------------------------------------------------------------------------

const cfgProp = "ut_box_cfg";
const boxProp = "ut_box_id";

function getCfg(player) {
  try {
    const raw = player.getDynamicProperty(cfgProp);
    if (typeof raw === "string") {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.groups)) return parsed;
    }
  } catch {
    /* fall through */
  }
  return defaultConfig();
}

function saveCfg(player, cfg) {
  try {
    player.setDynamicProperty(cfgProp, JSON.stringify(cfg));
  } catch {
    /* ignore */
  }
}

function heldItem(player) {
  try {
    return player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand);
  } catch {
    return undefined;
  }
}

function holdingBox(player) {
  return heldItem(player)?.typeId === IDS.box;
}

function boxEntity(player) {
  try {
    const id = player.getDynamicProperty(boxProp);
    if (typeof id !== "string") return undefined;
    const ent = world.getEntity(id);
    return ent && ent.isValid ? ent : undefined;
  } catch {
    return undefined;
  }
}

function boxContainer(player) {
  const ent = boxEntity(player);
  if (!ent) return undefined;
  try {
    return ent.getComponent("minecraft:inventory")?.container;
  } catch {
    return undefined;
  }
}

function summonBox(player, loc) {
  let ent = boxEntity(player);
  const target = loc ?? { x: player.location.x, y: player.location.y, z: player.location.z };
  try {
    if (!ent) {
      ent = player.dimension.spawnEntity("utils:boxstore", target);
      player.setDynamicProperty(boxProp, ent.id);
    } else {
      ent.teleport(target, { dimension: player.dimension });
    }
    return ent;
  } catch (err) {
    try {
      console.warn(`[box] summon failed: ${err}`);
    } catch {
      /* ignore */
    }
    return undefined;
  }
}

function maxFor(typeId) {
  try {
    return new ItemStack(typeId, 1).maxAmount || 64;
  } catch {
    return 64;
  }
}

// Insert a stack into the chest: merge into partial stacks of the same item,
// then fill empty slots, then sort the whole chest by item id so it is always
// organised. Returns how many items could not fit.
function insertItems(container, typeId, amount) {
  let left = amount;
  const max = maxFor(typeId);
  for (let i = 0; i < container.size && left > 0; i++) {
    const item = container.getItem(i);
    if (!item || item.typeId !== typeId || item.amount >= max) continue;
    const add = Math.min(max - item.amount, left);
    item.amount += add;
    left -= add;
    container.setItem(i, item);
  }
  for (let i = 0; i < container.size && left > 0; i++) {
    if (container.getItem(i)) continue;
    const add = Math.min(max, left);
    container.setItem(i, new ItemStack(typeId, add));
    left -= add;
  }
  if (left !== amount) sortContainer(container);
  return left;
}

function sortContainer(container) {
  try {
    const items = [];
    for (let i = 0; i < container.size; i++) {
      const item = container.getItem(i);
      if (item) items.push(item);
    }
    items.sort((a, b) => a.typeId.localeCompare(b.typeId) || b.amount - a.amount);
    for (let i = 0; i < container.size; i++) {
      container.setItem(i, items[i]);
    }
  } catch {
    /* ignore */
  }
}

function stackSummary(container) {
  if (!container) return "no chest summoned";
  let stacks = 0;
  let total = 0;
  for (let i = 0; i < container.size; i++) {
    const item = container.getItem(i);
    if (item) {
      stacks++;
      total += item.amount;
    }
  }
  return `${stacks} stacks, ${total} items`;
}

// ---------------------------------------------------------------------------
// Pickup routing
// ---------------------------------------------------------------------------

function onPickup(event) {
  try {
    const player = event.entity;
    if (!player || player.typeId !== "minecraft:player") return;
    if (event.item?.typeId !== "minecraft:item") return;
    const stack = event.item.getComponent("minecraft:item")?.itemStack;
    if (!stack) return;

    const cfg = getCfg(player);
    const box = { items: {} };
    // applyPickup only reads box.items for the max cap; read current chest count
    const container = boxContainer(player);
    if (container) {
      for (let i = 0; i < container.size; i++) {
        const it = container.getItem(i);
        if (it) box.items[it.typeId] = (box.items[it.typeId] ?? 0) + it.amount;
      }
    }
    const decision = applyPickup(box, cfg, stack.typeId, stack.amount);
    if (decision.pass > 0) return; // vanilla pickup handles it

    const itemEntityId = event.item.id;
    const typeId = stack.typeId;
    const store = decision.store;
    const destroy = decision.destroy;
    event.cancel = true;

    system.run(() => {
      try {
        const ent = world.getEntity(itemEntityId);
        if (destroy > 0) {
          try {
            ent?.remove();
          } catch {
            /* ignore */
          }
        } else if (ent) {
          const comp = ent.getComponent("minecraft:item");
          const st = comp?.itemStack;
          if (st && st.amount > store) {
            st.amount -= store;
            comp.itemStack = st;
          } else {
            ent.remove();
          }
        }
        if (store > 0) {
          let target = container;
          if (!target) {
            const summoned = summonBox(player);
            target = summoned?.getComponent("minecraft:inventory")?.container;
          }
          if (target) {
            const leftover = insertItems(target, typeId, store);
            if (leftover > 0) {
              // chest full: give the rest to the player rather than voiding it
              try {
                player.getComponent("minecraft:inventory")?.container?.addItem(new ItemStack(typeId, leftover));
              } catch {
                /* ignore */
              }
            }
          } else {
            try {
              player.getComponent("minecraft:inventory")?.container?.addItem(new ItemStack(typeId, store));
            } catch {
              /* ignore */
            }
          }
        }
      } catch (err) {
        try {
          console.warn(`[box] pickup apply failed: ${err}`);
        } catch {
          /* ignore */
        }
      }
    });
  } catch (err) {
    try {
      console.warn(`[box] pickup hook failed: ${err}`);
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------------------
// Menu (rules + groups)
// ---------------------------------------------------------------------------

async function settingsMenu(player) {
  const cfg = getCfg(player);
  const container = boxContainer(player);
  const form = new ActionFormData()
    .title("Storage Box")
    .body(`${stackSummary(container)}\nCollector: ${cfg.collector ? "ON" : "OFF"} | Delete unmatched: ${cfg.deleteUnmatched ? "ON" : "OFF"}\nGroups: ${cfg.groups.map((g) => g.name).join(", ") || "none"}`)
    .button("Summon chest in front of me")
    .button(`Collector: ${cfg.collector ? "ON" : "OFF"}`)
    .button(`Delete unmatched: ${cfg.deleteUnmatched ? "ON" : "OFF"}`)
    .button("Ignore held item")
    .button("Set max for held item")
    .button("New group")
    .button("Close");
  const res = await form.show(player);
  if (res.canceled || res.selection === 6) return;

  if (res.selection === 0) {
    const hit = player.getBlockFromViewDirection({ maxDistance: 6 })?.block;
    const loc = hit
      ? { x: hit.x + 0.5, y: hit.y + 1, z: hit.z + 0.5 }
      : { x: player.location.x, y: player.location.y, z: player.location.z };
    summonBox(player, loc);
    player.sendMessage("\u00a7aChest summoned - tap it to open the real inventory UI");
    return settingsMenu(player);
  }
  if (res.selection === 1) {
    cfg.collector = !cfg.collector;
    saveCfg(player, cfg);
    return settingsMenu(player);
  }
  if (res.selection === 2) {
    cfg.deleteUnmatched = !cfg.deleteUnmatched;
    saveCfg(player, cfg);
    return settingsMenu(player);
  }
  if (res.selection === 3) {
    const held = heldItem(player);
    if (held && held.typeId !== IDS.box && !cfg.ignore.includes(held.typeId)) {
      cfg.ignore.push(held.typeId);
      saveCfg(player, cfg);
      player.sendMessage(`\u00a7bIgnoring \u00a7f${prettyId(held.typeId)}\u00a7b (it stays in your inventory)`);
    }
    return settingsMenu(player);
  }
  if (res.selection === 4) {
    const held = heldItem(player);
    if (!held || held.typeId === IDS.box) return settingsMenu(player);
    const modal = new ModalFormData()
      .title(`Max: ${prettyId(held.typeId)}`)
      .textField("Max kept in the box (blank = no limit)", `e.g. 256`, String(cfg.max[held.typeId] ?? ""))
    const mres = await modal.show(player);
    if (!mres.canceled) {
      const raw = String((mres.formValues ?? [""])[0] ?? "").trim();
      if (raw === "") delete cfg.max[held.typeId];
      else if (/^\d+$/.test(raw)) cfg.max[held.typeId] = Number(raw);
      saveCfg(player, cfg);
    }
    return settingsMenu(player);
  }
  if (res.selection === 5) return newGroupMenu(player);
}

async function newGroupMenu(player) {
  const cfg = getCfg(player);
  const modal = new ModalFormData()
    .title("New group")
    .textField("Group name", "e.g. Building")
    .dropdown("Base rule", ["Custom (add items from hand)", "All items", "Wood", "Gems", "Ores", "Food", "Mob drops"], 0);
  const res = await modal.show(player);
  if (res.canceled) return settingsMenu(player);
  const values = res.formValues ?? [];
  const name = String(values[0] ?? "").trim();
  if (!name) return settingsMenu(player);
  const preset = ["custom", "all", "wood", "gems", "ores", "food", "mobdrops"][Number(values[1]) ?? 0] ?? "custom";
  if (!cfg.groups.some((g) => g.name === name)) {
    cfg.groups.push({ name, preset, items: [] });
    saveCfg(player, cfg);
    player.sendMessage(`\u00a7aGroup "${name}" added (${presetLabel(preset)})`);
  }
  return settingsMenu(player);
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

export function initBox() {
  world.beforeEvents.playerBreakBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player) return;
      if (event.itemStack?.typeId === IDS.box || holdingBox(player)) event.cancel = true;
    } catch {
      /* ignore */
    }
  });

  world.beforeEvents.entityItemPickup.subscribe((event) => {
    try {
      onPickup(event);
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
    const hit = player.getBlockFromViewDirection({ maxDistance: 6 });
    const loc = hit
      ? { x: hit.block.x + 0.5, y: hit.block.y + 1, z: hit.block.z + 0.5 }
      : undefined;
    summonBox(player, loc);
    system.run(() => {
      settingsMenu(player).catch((err) => {
        try {
          console.warn(`[box] menu failed: ${err}`);
        } catch {
          /* ignore */
        }
      });
    });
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
