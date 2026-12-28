import { EquipmentSlot, ItemStack, system, world } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";
import { IDS } from "./config.js";
import { applyPickup, defaultConfig, presetLabel, prettyId } from "./boxdata.js";

// ---------------------------------------------------------------------------
// Storage Box
//
// Storage is a REAL vanilla chest block (27 slots) placed in the world, so the
// stacks are always visible and open the normal chest screen (grid, icons,
// drag out) - no custom model involved.
//   - Storage Box item, left trigger / interact: sets the chest down in front
//     of you (sneak + interact = rules menu).
//   - Left trigger / interact on the chest: opens the vanilla inventory.
//   - Right trigger / attack on the chest: opens the rules menu (menu edits
//     the item in your hand: ignore / max).
//   - Everything you pick up is routed by the rules and merged, stacked and
//     sorted into the chest.
// ---------------------------------------------------------------------------

const cfgProp = "ut_box_cfg";
const posProp = "ut_box_pos";
const savedProp = "ut_box_saved";
const legacyEntityProp = "ut_box_id";

function readSaved(player) {
  try {
    const raw = player.getDynamicProperty(savedProp);
    if (typeof raw === "string" && raw.length > 1) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return arr;
    }
  } catch {
    /* ignore */
  }
  return [];
}

function writeSaved(player, items) {
  try {
    player.setDynamicProperty(savedProp, JSON.stringify(items));
  } catch {
    /* ignore */
  }
}

// Takes 1 Storage Box out of the main hand when the chest is set down.
function consumeHeldBox(player) {
  try {
    const eq = player.getComponent("minecraft:equippable");
    if (!eq) return false;
    const item = eq.getEquipment(EquipmentSlot.Mainhand);
    if (!item || item.typeId !== IDS.box) return false;
    if (item.amount > 1) {
      item.amount -= 1;
      eq.setEquipment(EquipmentSlot.Mainhand, item);
    } else {
      eq.setEquipment(EquipmentSlot.Mainhand, undefined);
    }
    return true;
  } catch {
    return false;
  }
}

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

// A player only gets box pickup routing if they actually own a Storage Box:
// one placed in the world or a box item somewhere in their inventory.
function ownsBox(player) {
  try {
    if (chestBlock(player)) return true;
    const inv = player.getComponent("minecraft:inventory")?.container;
    if (!inv) return false;
    for (let i = 0; i < inv.size; i++) {
      if (inv.getItem(i)?.typeId === IDS.box) return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

function getPos(player) {
  try {
    const raw = player.getDynamicProperty(posProp);
    if (typeof raw === "string") {
      const p = JSON.parse(raw);
      if (p && typeof p.x === "number" && typeof p.y === "number" && typeof p.z === "number") return p;
    }
  } catch {
    /* ignore */
  }
  return undefined;
}

function savePos(player, pos) {
  try {
    player.setDynamicProperty(posProp, JSON.stringify(pos));
  } catch {
    /* ignore */
  }
}

function samePos(a, b) {
  return !!a && !!b && a.x === b.x && a.y === b.y && a.z === b.z;
}

function blockAt(pos) {
  try {
    return world.getDimension(pos.dim).getBlock({ x: pos.x, y: pos.y, z: pos.z });
  } catch {
    return undefined;
  }
}

function chestBlock(player) {
  const pos = getPos(player);
  if (!pos) return undefined;
  const b = blockAt(pos);
  return b && b.typeId === "minecraft:chest" ? b : undefined;
}

function chestContainer(player) {
  try {
    return chestBlock(player)?.getComponent("minecraft:inventory")?.container;
  } catch {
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
  if (!container) return "no chest placed";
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

function readAll(container) {
  const out = [];
  if (!container) return out;
  for (let i = 0; i < container.size; i++) {
    const it = container.getItem(i);
    if (it) out.push({ typeId: it.typeId, amount: it.amount });
  }
  return out;
}

// Take the contents of the old (invisible) boxstore entity, if one still
// exists, so no items are lost when the chest becomes a real block.
function drainLegacyEntity(player) {
  const out = [];
  try {
    const id = player.getDynamicProperty(legacyEntityProp);
    if (typeof id !== "string") return out;
    const ent = world.getEntity(id);
    player.setDynamicProperty(legacyEntityProp, "");
    if (!ent || !ent.isValid) return out;
    const cont = ent.getComponent("minecraft:inventory")?.container;
    out.push(...readAll(cont));
    ent.remove();
  } catch {
    /* ignore */
  }
  return out;
}

// Where to put the chest block: on top of the block you look at, never inside
// your own body; if you look at your own block or the sky, 2 blocks ahead.
function placeLoc(player) {
  const dir = player.getViewDirection();
  const h = Math.hypot(dir.x, dir.z) || 1;
  const hit = player.getBlockFromViewDirection({ maxDistance: 6 })?.block?.location;
  if (hit) {
    const dx = hit.x + 0.5 - player.location.x;
    const dz = hit.z + 0.5 - player.location.z;
    if (dx * dx + dz * dz > 1.6 * 1.6) return { x: hit.x, y: hit.y + 1, z: hit.z };
  }
  return {
    x: Math.floor(player.location.x + (dir.x / h) * 2),
    y: Math.floor(player.location.y),
    z: Math.floor(player.location.z + (dir.z / h) * 2),
  };
}

// Place (or move) the real chest block in front of the player, carrying its
// contents along.
function summonBox(player, locIn) {
  try {
    const dim = player.dimension;
    let loc = locIn ?? placeLoc(player);
    const carried = drainLegacyEntity(player);
    carried.push(...readSaved(player));
    writeSaved(player, []);

    // pick up the old chest (if any) and remember its items
    const oldPos = getPos(player);
    if (oldPos) {
      const old = blockAt(oldPos);
      if (old && old.typeId === "minecraft:chest") {
        carried.push(...readAll(old.getComponent("minecraft:inventory")?.container));
        old.setType("minecraft:air");
      }
    }

    // find a free block: wanted spot, then one above it
    let block = dim.getBlock(loc);
    if (!block || block.typeId !== "minecraft:air") {
      const up = block ? dim.getBlock({ x: loc.x, y: loc.y + 1, z: loc.z }) : undefined;
      if (up && up.typeId === "minecraft:air") {
        loc = { x: loc.x, y: loc.y + 1, z: loc.z };
        block = up;
      }
    }
    if (!block || block.typeId !== "minecraft:air") {
      player.sendMessage("\u00a7cNo free space for the chest - aim at open ground or air in front of you");
      return undefined;
    }

    block.setType("minecraft:chest");
    const pos = { x: loc.x, y: loc.y, z: loc.z, dim: dim.id };
    savePos(player, pos);
    const container = block.getComponent("minecraft:inventory")?.container;
    if (container) {
      for (const it of carried) {
        const left = insertItems(container, it.typeId, it.amount);
        if (left > 0) {
          try {
            player.getComponent("minecraft:inventory")?.container?.addItem(new ItemStack(it.typeId, left));
          } catch {
            /* ignore */
          }
        }
      }
    }
    console.log(`[box] placed chest at ${loc.x},${loc.y},${loc.z} for ${player.name}`);
    player.sendMessage(`\u00a7aStorage chest at \u00a7f${loc.x} ${loc.y} ${loc.z}\u00a7r - tap it to open`);
    return block;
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

// Break the placed chest (owner only): items are stored inside the box item
// data (player property) so nothing drops, and the Storage Box item returns to
// the player. Next placement puts every item back into the new chest.
function pickUpBox(player) {
  try {
    const pos = getPos(player);
    const block = pos ? blockAt(pos) : undefined;
    if (!block || block.typeId !== "minecraft:chest") return;
    const items = readAll(block.getComponent("minecraft:inventory")?.container);
    block.setType("minecraft:air");
    writeSaved(player, items);
    try {
      player.setDynamicProperty(posProp, "");
    } catch {
      /* ignore */
    }
    const inv = player.getComponent("minecraft:inventory")?.container;
    const stack = new ItemStack(IDS.box, 1);
    let left = 1;
    try {
      left = inv?.addItem(stack)?.amount ?? 0;
    } catch {
      left = 1;
    }
    if (left > 0) {
      try {
        player.dimension.spawnItem(new ItemStack(IDS.box, left), player.location);
      } catch {
        /* ignore */
      }
    }
    console.log(`[box] ${player.name} picked up the chest (${items.length} stacks kept)`);
    player.sendMessage("\u00a7aStorage Box picked up - its items are kept inside");
  } catch (err) {
    try {
      console.warn(`[box] pickup box failed: ${err}`);
    } catch {
      /* ignore */
    }
  }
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
    const container = chestContainer(player);
    // players without a Storage Box (no placed chest, no box item) are never
    // intercepted - normal vanilla pickups
    if (!ownsBox(player)) return;
    // Counts come from the placed chest, or from the items stored inside the
    // box item when it is not placed (so rules and max caps work either way).
    const box = { items: {} };
    if (container) {
      for (let i = 0; i < container.size; i++) {
        const it = container.getItem(i);
        if (it) box.items[it.typeId] = (box.items[it.typeId] ?? 0) + it.amount;
      }
    } else {
      for (const it of readSaved(player)) {
        box.items[it.typeId] = (box.items[it.typeId] ?? 0) + it.amount;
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
          const target = chestContainer(player);
          if (target) {
            const leftover = insertItems(target, typeId, store);
            if (leftover > 0) {
              try {
                player.getComponent("minecraft:inventory")?.container?.addItem(new ItemStack(typeId, leftover));
              } catch {
                /* ignore */
              }
            }
          } else {
            // chest not placed: keep the items inside the box until it is put down
            const saved = readSaved(player);
            const row = saved.find((x) => x.typeId === typeId);
            if (row) row.amount += store;
            else saved.push({ typeId, amount: store });
            writeSaved(player, saved);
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
  const container = chestContainer(player);
  const form = new ActionFormData()
    .title("Storage Box")
    .body(`${stackSummary(container)}\n\u00a77Tap an option to see what it does.\u00a7r`)
    .button("Place chest in front of me")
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
      "Place chest",
      "Places a real chest block in front of you and consumes the Storage Box item. Left trigger on the chest opens the normal chest screen.\n\nPunch (right trigger) the chest to open this rules menu holding any item. Sneak + mine the chest to pick the Storage Box back up - its items stay inside.",
      container ? stackSummary(container) : "No chest placed yet",
      "Place chest",
      async () => {
        if (holdingBox(player)) consumeHeldBox(player);
        summonBox(player, placeLoc(player));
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
      "Adds the item in your hand to the ignore list. Ignored items always go straight into your inventory untouched - the box will never store them and never delete them.\n\nTo use it: hold the item you want to ignore and punch the chest to open this menu.",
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
      "Sets how many of the item in your hand the box is allowed to keep. Once the box holds that many, extra items of the same type you pick up are deleted. Leave it blank to remove the limit.\n\nTo use it: hold the item you want to cap and punch the chest to open this menu.",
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
  const openMenu = (player) => {
    if (!player) return;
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

  // Does this block belong to any online player's Storage Box chest?
  const isBoxChest = (block) => {
    try {
      const loc = block.location;
      for (const p of world.getAllPlayers()) {
        const pos = getPos(p);
        if (pos && pos.x === loc.x && pos.y === loc.y && pos.z === loc.z) return true;
      }
    } catch {
      /* ignore */
    }
    return false;
  };

  world.beforeEvents.playerBreakBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player) return;
      // chest protects itself: the owner breaks it to pick the box back up
      // (contents stay inside the box, nothing drops)
      if (isBoxChest(event.block)) {
        event.cancel = true;
        const loc = event.block.location;
        const pos = getPos(player);
        if (player.isSneaking && pos && pos.x === loc.x && pos.y === loc.y && pos.z === loc.z) {
          system.run(() => pickUpBox(player));
        } else if (player.isSneaking) {
          try {
            player.sendMessage("\u00a7cThat is someone else's Storage Box");
          } catch {
            /* ignore */
          }
        }
        return;
      }
      if (event.itemStack?.typeId === IDS.box || holdingBox(player)) event.cancel = true;
    } catch {
      /* ignore */
    }
  });

  // Right trigger (attack / punch) on the chest: opens the rules menu.
  // Sneak + attack (keep mining) picks the box back up instead.
  world.afterEvents.playerStartBreakingBlock?.subscribe((event) => {
    try {
      const player = event.player;
      if (!player) return;
      if (!isBoxChest(event.block)) return;
      if (player.isSneaking) return;
      openMenu(player);
    } catch {
      /* ignore */
    }
  });

  world.beforeEvents.entityItemPickup?.subscribe((event) => {
    try {
      onPickup(event);
    } catch {
      /* ignore */
    }
  });

  // Sneak + interact on the chest: open the rules menu (no sneak = vanilla
  // chest UI opens normally).
  world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player || !event.isFirstEvent) return;
      if (!isBoxChest(event.block)) return;
      if (player.isSneaking) {
        event.cancel = true;
        openMenu(player);
      } else if (holdingBox(player)) {
        // holding the box item while tapping the chest: just open the chest,
        // do not move it around
        event.cancel = false;
      }
    } catch {
      /* ignore */
    }
  });

  // Storage Box item: left trigger / interact = set the chest down (the item
  // leaves the hand and becomes the placed chest). Sneak + interact = rules
  // menu.
  const trigger = (player, targetBlock) => {
    if (!player) return;
    if (targetBlock && isBoxChest(targetBlock)) return;
    if (player.isSneaking) return openMenu(player);
    if (!holdingBox(player)) return;
    if (!consumeHeldBox(player)) return;
    summonBox(player, placeLoc(player));
  };

  world.afterEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player) return;
      if (event.itemStack?.typeId !== IDS.box && !holdingBox(player)) return;
      trigger(player, event.block);
    } catch {
      /* ignore */
    }
  });

  world.afterEvents.itemUse.subscribe((event) => {
    try {
      const player = event.source;
      if (!player || event.itemStack?.typeId !== IDS.box) return;
      trigger(player, undefined);
    } catch {
      /* ignore */
    }
  });

  world.afterEvents.entityHitBlock.subscribe((event) => {
    try {
      const player = event.damagingEntity;
      if (!player || player.typeId !== "minecraft:player") return;
      if (!holdingBox(player)) return;
      const hit = event.hitBlock;
      if (hit && isBoxChest(hit)) return;
      trigger(player, undefined);
    } catch {
      /* ignore */
    }
  });
}
