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
      try {
        ent.nameTag = "Storage Box";
      } catch {
        /* ignore */
      }
      console.log(`[box] spawned boxstore ${ent.id} at ${Math.floor(target.x)},${Math.floor(target.y)},${Math.floor(target.z)}`);
    } else {
      ent.teleport(target, { dimension: player.dimension });
      console.log(`[box] moved boxstore ${ent.id} to ${Math.floor(target.x)},${Math.floor(target.y)},${Math.floor(target.z)}`);
    }
    try {
      player.sendMessage(`\u00a7aStorage chest at \u00a7f${Math.floor(target.x)} ${Math.floor(target.y)} ${Math.floor(target.z)}\u00a7r - tap it to open`);
    } catch {
      /* ignore */
    }
    return ent;
  } catch (err) {
    try {
      console.warn(`[box] summon failed: ${err}`);
      player.sendMessage(`\u00a7cChest summon failed: ${err}`);
    } catch {
      /* ignore */
    }
    return undefined;
  }
}

// Where to drop the chest: the block you look at, but never inside your own
// body (invisible in first person) - if you look at your own block or the sky,
// put it 2 blocks in front of you instead.
function placeLoc(player) {
  const dir = player.getViewDirection();
  const h = Math.hypot(dir.x, dir.z) || 1;
  const hit = player.getBlockFromViewDirection({ maxDistance: 6 })?.block?.location;
  if (hit) {
    const dx = hit.x + 0.5 - player.location.x;
    const dz = hit.z + 0.5 - player.location.z;
    if (dx * dx + dz * dz > 1.6 * 1.6) return { x: hit.x + 0.5, y: hit.y + 1, z: hit.z + 0.5 };
  }
  return {
    x: player.location.x + (dir.x / h) * 2,
    y: player.location.y,
    z: player.location.z + (dir.z / h) * 2,
  };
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

// A detail page: shows the explanation of the selected option, the current
// state, and one big action button plus Back. There is no hover/focus event in
// server-ui, so "selected" = tap the option to open its own page.
async function detailMenu(player, title, explanation, current, actionLabel, onAction) {
  const form = new ActionFormData()
    .title(title)
    .body(`${explanation}${current ? `\n\n\u00a7eCurrent: \u00a7f${current}` : ""}`)
    .button(actionLabel)
    .button("Back");
  const res = await form.show(player);
  if (res.canceled || res.selection === 1) return settingsMenu(player);
  if (res.selection === 0) await onAction();
  return settingsMenu(player);
}

async function settingsMenu(player) {
  const cfg = getCfg(player);
  const container = boxContainer(player);
  const form = new ActionFormData()
    .title("Storage Box")
    .body(`${stackSummary(container)}\n\u00a77Tap an option to see what it does.\u00a7r`)
    .button("Summon chest in front of me")
    .button(`Collector: ${cfg.collector ? "ON" : "OFF"}`)
    .button(`Delete unmatched: ${cfg.deleteUnmatched ? "ON" : "OFF"}`)
    .button("Ignore held item")
    .button("Max for held item")
    .button(`Groups (${cfg.groups.length})`)
    .button("Close");
  const res = await form.show(player);
  if (res.canceled || res.selection === 6) return;

  if (res.selection === 0) {
    return detailMenu(
      player,
      "Summon chest",
      "Places the storage chest in the block you are looking at (or at your feet). The chest is the real storage - tap it in the world to open the vanilla inventory screen and take items out.\n\nPunch the chest (or sneak-tap it) to bring this rules menu back up, holding whatever item you want to edit.",
      container ? stackSummary(container) : "No chest summoned yet",
      "Summon chest",
      async () => {
        summonBox(player, placeLoc(player));
        player.sendMessage("\u00a7aChest summoned - tap it to open the real inventory UI");
      },
    );
  }
  if (res.selection === 1) {
    return detailMenu(
      player,
      "Collector",
      "When ON, every item you pick up is handled by the box: items that match one of your groups go into the chest (merged, stacked and sorted), the rest are deleted or left to you depending on Delete unmatched.\n\nWhen OFF, pickups behave like normal Minecraft and the chest just keeps whatever is already inside.",
      `${cfg.collector ? "ON" : "OFF"}`,
      cfg.collector ? "Turn collector OFF" : "Turn collector ON",
      async () => {
        cfg.collector = !cfg.collector;
        saveCfg(player, cfg);
      },
    );
  }
  if (res.selection === 2) {
    return detailMenu(
      player,
      "Delete unmatched",
      "When ON, any picked-up item that does not belong to one of your groups is deleted on the spot (it never reaches your inventory or the chest).\n\nWhen OFF, items that match no group simply go into your inventory as normal.",
      `${cfg.deleteUnmatched ? "ON" : "OFF"}`,
      cfg.deleteUnmatched ? "Turn delete unmatched OFF" : "Turn delete unmatched ON",
      async () => {
        cfg.deleteUnmatched = !cfg.deleteUnmatched;
        saveCfg(player, cfg);
      },
    );
  }
  if (res.selection === 3) {
    const held = heldItem(player);
    const heldName = held && held.typeId !== IDS.box ? prettyId(held.typeId) : undefined;
    return detailMenu(
      player,
      "Ignore held item",
      "Adds the item in your hand to the ignore list. Ignored items always go straight into your inventory untouched - the box will never store them and never delete them.\n\nTo use it: hold the item you want to ignore and open this menu by punching the chest (or sneak-tapping it).",
      cfg.ignore.length ? cfg.ignore.map(prettyId).join(", ") : "nothing ignored",
      heldName ? `Ignore ${heldName}` : "Hold an item first",
      async () => {
        if (!heldName) return;
        if (!cfg.ignore.includes(held.typeId)) {
          cfg.ignore.push(held.typeId);
          saveCfg(player, cfg);
          player.sendMessage(`\u00a7bIgnoring \u00a7f${heldName}\u00a7b (it stays in your inventory)`);
        }
      },
    );
  }
  if (res.selection === 4) {
    const held = heldItem(player);
    const heldName = held && held.typeId !== IDS.box ? prettyId(held.typeId) : undefined;
    return detailMenu(
      player,
      "Max for held item",
      "Sets how many of the item in your hand the box is allowed to keep. Once the chest holds that many, extra items of the same type you pick up are deleted. Leave it blank to remove the limit.\n\nTo use it: hold the item you want to cap and open this menu by punching the chest (or sneak-tapping it).",
      heldName ? `${heldName}: ${cfg.max[held.typeId] ?? "no limit"}` : "hold an item to see its cap",
      heldName ? `Set max for ${heldName}` : "Hold an item first",
      async () => {
        if (!heldName) return;
        const modal = new ModalFormData()
          .title(`Max: ${heldName}`)
          .textField("Max kept in the box (blank = no limit)", "e.g. 256", String(cfg.max[held.typeId] ?? ""));
        const mres = await modal.show(player);
        if (!mres.canceled) {
          const raw = String((mres.formValues ?? [""])[0] ?? "").trim();
          if (raw === "") delete cfg.max[held.typeId];
          else if (/^\d+$/.test(raw)) cfg.max[held.typeId] = Number(raw);
          saveCfg(player, cfg);
        }
      },
    );
  }
  if (res.selection === 5) return groupsMenu(player);
}

async function groupsMenu(player) {
  const cfg = getCfg(player);
  const form = new ActionFormData()
    .title("Groups")
    .body(`\u00a7eGroups decide what the box accepts.\u00a7r An item that matches any group goes into the chest.\n\n${cfg.groups.map((g) => `- ${g.name} (${presetLabel(g.preset)})`).join("\n") || "no groups yet"}`)
    .button("New group")
    .button("Back");
  const res = await form.show(player);
  if (res.canceled || res.selection === 1) return settingsMenu(player);
  return newGroupMenu(player);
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

  const openMenu = (player) => {
    try {
      console.log(`[box] ${player.name} opened the box menu`);
    } catch {
      /* ignore */
    }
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

  // Chest as the menu button: punch the chest or sneak-tap it with ANY item in
  // hand, so the item you hold is the item the menu edits (ignore / max).
  world.beforeEvents.entityHurt.subscribe((event) => {
    try {
      if (event.hurtEntity?.typeId === "utils:boxstore") event.cancel = true;
    } catch {
      /* ignore */
    }
  });

  world.afterEvents.entityHitEntity.subscribe((event) => {
    try {
      const player = event.damagingEntity;
      if (!player || player.typeId !== "minecraft:player") return;
      if (event.hitEntity?.typeId !== "utils:boxstore") return;
      openMenu(player);
    } catch {
      /* ignore */
    }
  });

  world.beforeEvents.playerInteractWithEntity?.subscribe((event) => {
    try {
      if (!event.player?.isSneaking) return;
      if (event.target?.typeId !== "utils:boxstore") return;
      event.cancel = true;
      openMenu(event.player);
    } catch {
      /* ignore */
    }
  });

  // Storage Box item (left trigger / interact): just sets the chest down in
  // front of the player. Left trigger on the chest opens the real inventory,
  // right trigger (attack) on the chest opens the rules menu.
  const trigger = (player) => {
    if (!player) return;
    if (player.isSneaking) return openMenu(player);
    summonBox(player, placeLoc(player));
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
