import { EquipmentSlot, ItemStack, system, world } from "@minecraft/server";
import { ActionFormData, CustomForm, ModalFormData } from "@minecraft/server-ui";
import { IDS } from "./config.js";
import { applyPickup, defaultConfig, inGroup, presetLabel, prettyId } from "./boxdata.js";
import { isWearingBackpack } from "./backpack.js";

// ---------------------------------------------------------------------------
// Storage Box (container entity version)
//
// The placed box is a container entity (utils:boxstore, 27 slots) with a void
// chest look, so tapping it opens the real 3x9 chest screen with the player's
// inventory below. State:
//   - the entity container holds the stacks currently shown (the active view)
//   - player dynamic property ut_box_saved holds the stacks hidden by the view
//     filter (and the stacks carried inside the box item while it is in hand)
//   - ut_box_view holds the active group name ("all" or a group name)
//   - ut_box_cfg holds the rules / groups
//
// Controls:
//   - Storage Box item, interact (not sneaking): sets the box down (item is
//     consumed).
//   - Tap the box: real 3x9 inventory screen (current view).
//   - Sneak + tap the box, or sneak + interact with the item: groups modal
//     (pick the view group / Settings).
//   - Punch the box: same groups modal. Sneak + punch: pick the box back up
//     (contents kept inside the box item, nothing drops).
// ---------------------------------------------------------------------------

const cfgProp = "ut_box_cfg";
const entityProp = "ut_box_id";
const savedProp = "ut_box_saved";
const viewProp = "ut_box_view";

function log(msg) {
  try {
    console.log(`[box] ${msg}`);
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------- properties

function getCfg(player) {
  try {
    const raw = player.getDynamicProperty(cfgProp);
    if (typeof raw === "string") {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.groups)) {
        // migrate: old "Mob drops" group becomes "Misc"
        for (const g of parsed.groups) {
          if (g.preset === "mobdrops" || g.name === "Mob drops") {
            g.preset = "misc";
            g.name = "Misc";
          }
          // the "wood" preset is now called Trees; rename untouched default groups
          if (g.preset === "wood" && g.name === "Wood") g.name = "Trees";
        }
        // make sure every default group exists (new presets arrive here)
        for (const g of defaultConfig().groups) {
          if (!parsed.groups.some((x) => x.name === g.name || x.preset === g.preset)) parsed.groups.push(g);
        }
        return parsed;
      }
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

function storeAdd(player, typeId, amount) {
  if (amount <= 0) return;
  const saved = readSaved(player);
  const row = saved.find((x) => x.typeId === typeId);
  if (row) row.amount += amount;
  else saved.push({ typeId, amount });
  writeSaved(player, saved);
}

function getView(player) {
  try {
    const v = player.getDynamicProperty(viewProp);
    if (typeof v === "string" && v.length > 0) return v;
  } catch {
    /* ignore */
  }
  return "all";
}

function setView(player, name) {
  try {
    player.setDynamicProperty(viewProp, name);
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------- entity / items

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

const ENTITY = "utils:boxstore";

function boxEntity(player) {
  try {
    const id = player.getDynamicProperty(entityProp);
    if (typeof id !== "string" || !id) return undefined;
    const ent = world.getEntity(id);
    return ent && ent.isValid && ent.typeId === ENTITY ? ent : undefined;
  } catch {
    return undefined;
  }
}

function boxContainer(player) {
  try {
    return boxEntity(player)?.getComponent("minecraft:inventory")?.container;
  } catch {
    return undefined;
  }
}

function carriesBackpack(player) {
  try {
    const inv = player.getComponent("minecraft:inventory")?.container;
    if (!inv) return false;
    for (let i = 0; i < inv.size; i++) {
      if (inv.getItem(i)?.typeId === IDS.backpack) return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

function ownsBox(player) {
  try {
    if (boxEntity(player)) return true;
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

function maxFor(typeId) {
  try {
    return new ItemStack(typeId, 1).maxAmount || 64;
  } catch {
    return 64;
  }
}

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
    for (let i = 0; i < container.size; i++) container.setItem(i, items[i]);
  } catch {
    /* ignore */
  }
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

function addToList(list, typeId, amount) {
  if (amount <= 0) return;
  const row = list.find((x) => x.typeId === typeId);
  if (row) row.amount += amount;
  else list.push({ typeId, amount });
}

// Move everything in the container back into the hidden store.
function containerToStore(player) {
  const container = boxContainer(player);
  if (!container) return;
  const items = readAll(container);
  if (!items.length) return;
  const saved = readSaved(player);
  for (const it of items) addToList(saved, it.typeId, it.amount);
  writeSaved(player, saved);
  for (let i = 0; i < container.size; i++) container.setItem(i, undefined);
}

function matchesView(typeId, cfg, view) {
  if (view === "all") return true;
  const g = cfg.groups.find((x) => x.name === view);
  return g ? inGroup(typeId, g) : true;
}

// Move the items that match the active view out of the hidden store and into
// the container (as much as fits).
function storeToContainer(player, view) {
  const container = boxContainer(player);
  if (!container) return;
  const cfg = getCfg(player);
  const saved = readSaved(player);
  const rest = [];
  for (const it of saved) {
    if (it.amount > 0 && matchesView(it.typeId, cfg, view)) {
      const left = insertItems(container, it.typeId, it.amount);
      if (left > 0) rest.push({ typeId: it.typeId, amount: left });
    } else if (it.amount > 0) {
      rest.push(it);
    }
  }
  writeSaved(player, rest);
}

function viewLabel(view) {
  return view === "all" ? "All" : view;
}

function applyView(player, view) {
  containerToStore(player);
  setView(player, view);
  storeToContainer(player, view);
  try {
    const ent = boxEntity(player);
    if (ent) ent.nameTag = `Storage Box - ${viewLabel(view)}`;
  } catch {
    /* ignore */
  }
}

function countsOf(player) {
  const out = {};
  const container = boxContainer(player);
  for (const it of readAll(container)) out[it.typeId] = (out[it.typeId] ?? 0) + it.amount;
  for (const it of readSaved(player)) out[it.typeId] = (out[it.typeId] ?? 0) + it.amount;
  return out;
}

function stackSummary(player) {
  const counts = countsOf(player);
  let total = 0;
  let types = 0;
  for (const n of Object.values(counts)) {
    total += n;
    types++;
  }
  const view = getView(player);
  const hidden = readSaved(player).reduce((s, x) => s + x.amount, 0);
  return `${types} item types, ${total} items${hidden > 0 ? ` (${hidden} hidden by view "${view}")` : ""}`;
}

// ---------------------------------------------------------------- placement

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
    y: Math.floor(player.location.y),
    z: player.location.z + (dir.z / h) * 2,
  };
}

function spawnBox(player, loc) {
  try {
    const target = loc ?? placeLoc(player);
    let ent = boxEntity(player);
    if (!ent) {
      ent = player.dimension.spawnEntity(ENTITY, target);
      player.setDynamicProperty(entityProp, ent.id);
      try {
        ent.nameTag = `Storage Box - ${viewLabel(getView(player))}`;
      } catch {
        /* ignore */
      }
      log(`placed box ${ent.id} at ${Math.floor(target.x)},${Math.floor(target.y)},${Math.floor(target.z)} for ${player.name}`);
    } else {
      containerToStore(player);
      ent.teleport(target, { dimension: player.dimension });
    }
    return ent;
  } catch (err) {
    try {
      console.warn(`[box] place failed: ${err}`);
      player.sendMessage(`\u00a7cCould not place the box: ${err}`);
    } catch {
      /* ignore */
    }
    return undefined;
  }
}

function placeFromItem(player) {
  if (!holdingBox(player)) return;
  if (boxEntity(player)) {
    // already placed (creative has a second item): just move it
    if (!consumeHeldBox(player)) return;
    spawnBox(player, placeLoc(player));
    applyView(player, getView(player));
    return;
  }
  if (!consumeHeldBox(player)) return;
  if (spawnBox(player, placeLoc(player))) {
    setView(player, "all");
    storeToContainer(player, "all");
    player.sendMessage("\u00a7aStorage Box placed - tap it to open, sneak + tap for groups");
  }
}

function pickUpBox(player) {
  try {
    const ent = boxEntity(player);
    if (!ent) return;
    containerToStore(player);
    ent.remove();
    try {
      player.setDynamicProperty(entityProp, "");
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
    log(`${player.name} picked up the box`);
    player.sendMessage("\u00a7aStorage Box picked up - its items are kept inside");
  } catch (err) {
    try {
      console.warn(`[box] pick up failed: ${err}`);
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------- pickup routing

function onPickup(event) {
  try {
    const player = event.entity;
    if (!player || player.typeId !== "minecraft:player") return;
    if (event.item?.typeId !== "minecraft:item") return;
    const stack = event.item.getComponent("minecraft:item")?.itemStack;
    if (!stack) return;
    if (!ownsBox(player)) return;
    // carrying the Aether Backpack at all (worn or in the inventory): the box
    // must not collect pickups while the backpack is off; only wearing it
    // enables collection (handled by the backpack's own collector).
    if (isWearingBackpack(player) || carriesBackpack(player)) return;

    const cfg = getCfg(player);
    const counts = countsOf(player);
    const decision = applyPickup({ items: counts }, cfg, stack.typeId, stack.amount);
    if (decision.pass > 0) return;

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
          const container = boxContainer(player);
          if (container) {
            const leftover = insertItems(container, typeId, store);
            if (leftover > 0) storeAdd(player, typeId, leftover);
          } else {
            storeAdd(player, typeId, store);
          }
          try {
            player.playSound("random.pop", { volume: 0.3, pitch: 1.1 + Math.random() * 0.3 });
          } catch {
            /* ignore */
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

// ---------------------------------------------------------------- menus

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

async function viewMenu(player) {
  const cfg = getCfg(player);
  const active = getView(player);
  const entries = [
    { label: "All items", view: "all" },
    ...cfg.groups.map((g) => ({ label: g.name, view: g.name })),
  ];
  let chosen;
  const summary = `${boxEntity(player) ? stackSummary(player) : "Storage Box is not placed"}\nActive view: ${active === "all" ? "All items" : active}`;

  // Data-driven CustomForm lets several buttons sit in one row (grid).
  try {
    const form = new CustomForm(player, "Storage Box");
    form.label(summary);
    // multiButtonRow supports at most 3 buttons per row
    for (let i = 0; i < entries.length; i += 3) {
      const row = entries.slice(i, i + 3).map((e) => ({
        // plain labels only: colour-code prefixes render as a weird glyph in
        // CustomForm buttons and push the name into an ellipsis
        label: e.label,
        onClick: () => {
          chosen = e.view;
          try {
            form.close();
          } catch {
            /* ignore */
          }
        },
      }));
      form.multiButtonRow(row);
    }
    form.multiButtonRow([
      {
        label: "Settings",
        onClick: () => {
          chosen = "@settings";
          try {
            form.close();
          } catch {
            /* ignore */
          }
        },
      },
      {
        label: "Close",
        onClick: () => {
          try {
            form.close();
          } catch {
            /* ignore */
          }
        },
      },
    ]);
    await form.show();
  } catch (err) {
    // Fallback: single-column ActionFormData list
    log(`custom form unavailable, falling back (${err})`);
    const form = new ActionFormData().title("Storage Box").body(summary);
    form.button(`All items${active === "all" ? "  \u00a7a(active)" : ""}`);
    for (const g of cfg.groups) form.button(`${g.name}${active === g.name ? "  \u00a7a(active)" : ""}`);
    form.button("Settings");
    form.button("Close");
    const res = await form.show(player);
    if (res.canceled) return;
    const settingsIndex = 1 + cfg.groups.length;
    if (res.selection === settingsIndex + 1) return;
    if (res.selection === settingsIndex) return settingsMenu(player);
    chosen = res.selection === 0 ? "all" : cfg.groups[res.selection - 1]?.name;
  }

  if (!chosen) return;
  if (chosen === "@settings") return settingsMenu(player);
  if (!boxEntity(player)) {
    player.sendMessage("\u00a7ePlace the Storage Box first (interact with the item)");
    return viewMenu(player);
  }
  applyView(player, chosen);
  player.sendMessage(`\u00a7aView set to \u00a7f${viewLabel(chosen)}\u00a7a - tap the box to open the 3x9 screen`);
}

async function settingsMenu(player) {
  const cfg = getCfg(player);
  const form = new ActionFormData()
    .title("Storage Box - Settings")
    .body(`${boxEntity(player) ? stackSummary(player) : "Storage Box is not placed"}\n\u00a77Tap an option to see what it does.\u00a7r`)
    .button(`Collector: ${cfg.collector ? "ON" : "OFF"}`)
    .button(`Delete unmatched: ${cfg.deleteUnmatched ? "ON" : "OFF"}`)
    .button("Ignore held item")
    .button("Max for held item")
    .button(`Groups (${cfg.groups.length})`)
    .button("Back");
  const res = await form.show(player);
  if (res.canceled || res.selection === 5) return viewMenu(player);

  if (res.selection === 0) {
    return detailMenu(
      player,
      "Collector",
      "When ON, items you pick up are handled by the box: items matching one of your groups go into the box (merged, stacked, sorted), the rest follow Delete unmatched. When OFF, pickups behave like normal Minecraft.",
      `${cfg.collector ? "ON" : "OFF"}`,
      cfg.collector ? "Turn collector OFF" : "Turn collector ON",
      async () => {
        cfg.collector = !cfg.collector;
        saveCfg(player, cfg);
      },
    );
  }
  if (res.selection === 1) {
    return detailMenu(
      player,
      "Delete unmatched",
      "When ON, a picked-up item that does not belong to any group is deleted on the spot. When OFF (default), it goes into your inventory as normal.",
      `${cfg.deleteUnmatched ? "ON" : "OFF"}`,
      cfg.deleteUnmatched ? "Turn delete unmatched OFF" : "Turn delete unmatched ON",
      async () => {
        cfg.deleteUnmatched = !cfg.deleteUnmatched;
        saveCfg(player, cfg);
      },
    );
  }
  if (res.selection === 2) {
    const held = heldItem(player);
    const heldName = held && held.typeId !== IDS.box ? prettyId(held.typeId) : undefined;
    return detailMenu(
      player,
      "Ignore held item",
      "Adds the item in your hand to the ignore list. Ignored items always go straight into your inventory untouched - never stored, never deleted.\n\nHold the item you want to ignore and open this menu (punch the box, or sneak + tap it).",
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
  if (res.selection === 3) {
    const held = heldItem(player);
    const heldName = held && held.typeId !== IDS.box ? prettyId(held.typeId) : undefined;
    return detailMenu(
      player,
      "Max for held item",
      "Sets how many of the item in your hand the box keeps. Once the box holds that many, extra picked up items of that type are deleted. Blank = no limit.\n\nHold the item you want to cap and open this menu (punch the box, or sneak + tap it).",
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
  if (res.selection === 4) {
    const groupsForm = new ActionFormData()
      .title("Groups")
      .body(`\u00a7eGroups are both the view filter and what the box collects.\u00a7r\n\n${cfg.groups.map((g) => `- ${g.name} (${presetLabel(g.preset)})${g.items?.length ? ` +${g.items.length}` : ""}`).join("\n") || "no groups yet"}`)
      .button("New group")
      .button("Add held item to group")
      .button("Back");
    const gres = await groupsForm.show(player);
    if (gres.canceled || gres.selection === 2) return settingsMenu(player);
    if (gres.selection === 1) {
      const held = heldItem(player);
      if (!held || held.typeId === IDS.box) {
        player.sendMessage("\u00a7eHold the item you want to add to a group first");
        return settingsMenu(player);
      }
      const pick = new ActionFormData()
        .title("Add held item to group")
        .body(`Item: \u00a7f${prettyId(held.typeId)}`);
      for (const g of cfg.groups) pick.button(g.name);
      pick.button("Back");
      const pres = await pick.show(player);
      if (pres.canceled || pres.selection >= cfg.groups.length) return settingsMenu(player);
      const g = cfg.groups[pres.selection];
      g.items = Array.isArray(g.items) ? g.items : [];
      if (!g.items.includes(held.typeId)) {
        g.items.push(held.typeId);
        saveCfg(player, cfg);
        player.sendMessage(`\u00a7aAdded \u00a7f${prettyId(held.typeId)}\u00a7a to group \u00a7f${g.name}`);
      } else {
        player.sendMessage(`\u00a7e${prettyId(held.typeId)} is already in \u00a7f${g.name}`);
      }
      return settingsMenu(player);
    }
    const modal = new ModalFormData()
      .title("New group")
      .textField("Group name", "e.g. Building")
      .dropdown("Base rule", ["Custom (add items from hand)", "All items", "Trees", "Ore", "Food", "Misc", "Build / Redstone", "Tools", "Blocks"], 0);
    const res2 = await modal.show(player);
    if (!res2.canceled) {
      const values = res2.formValues ?? [];
      const name = String(values[0] ?? "").trim();
      const preset = ["custom", "all", "wood", "ore", "food", "misc", "build", "tools", "blocks"][Number(values[1]) ?? 0] ?? "custom";
      if (name && !cfg.groups.some((g) => g.name === name)) {
        cfg.groups.push({ name, preset, items: [] });
        saveCfg(player, cfg);
        player.sendMessage(`\u00a7aGroup "${name}" added (${presetLabel(preset)})`);
      }
    }
    return settingsMenu(player);
  }
}

// ---------------------------------------------------------------- wiring

export function initBox() {
  const openViewMenu = (player) => {
    system.run(() => {
      viewMenu(player).catch((err) => {
        try {
          console.warn(`[box] menu failed: ${err}`);
        } catch {
          /* ignore */
        }
      });
    });
  };

  world.beforeEvents.playerBreakBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player) return;
      if (event.itemStack?.typeId === IDS.box || holdingBox(player)) event.cancel = true;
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

  // Box entity: protected from damage; sneak+tap opens the groups modal,
  // plain tap opens the vanilla 3x9 container screen.
  world.beforeEvents.entityHurt.subscribe((event) => {
    try {
      if (event.hurtEntity?.typeId === ENTITY) event.cancel = true;
    } catch {
      /* ignore */
    }
  });

  world.beforeEvents.playerInteractWithEntity?.subscribe((event) => {
    try {
      if (event.target?.typeId !== ENTITY) return;
      const player = event.player;
      if (boxEntity(player)?.id !== event.target.id) {
        event.cancel = true;
        try {
          player.sendMessage("\u00a7cThat is someone else's Storage Box");
        } catch {
          /* ignore */
        }
        return;
      }
      if (player.isSneaking) {
        event.cancel = true;
        openViewMenu(player);
      }
    } catch {
      /* ignore */
    }
  });

  // Punch the box: groups modal. Sneak + punch: pick the box back up.
  world.afterEvents.entityHitEntity.subscribe((event) => {
    try {
      const player = event.damagingEntity;
      if (!player || player.typeId !== "minecraft:player") return;
      if (event.hitEntity?.typeId !== ENTITY) return;
      if (boxEntity(player)?.id !== event.hitEntity.id) return;
      if (player.isSneaking) pickUpBox(player);
      else openViewMenu(player);
    } catch {
      /* ignore */
    }
  });

  // Storage Box item: interact places the box; sneak + interact opens the
  // groups modal.
  const trigger = (player) => {
    if (!player) return;
    if (player.isSneaking) return openViewMenu(player);
    placeFromItem(player);
  };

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

  // Rough server health sample: real ms between 20-tick (1 s) callbacks.
  let lastSample = Date.now();
  const secDeltas = [];
  system.runInterval(() => {
    const now = Date.now();
    secDeltas.push(now - lastSample);
    lastSample = now;
    if (secDeltas.length > 30) secDeltas.shift();
  }, 20);

  // Diagnostic: /scriptevent utils:boxinfo dumps every online player's box config
  system.afterEvents.scriptEventReceive.subscribe((event) => {
    try {
      if (event.id === "utils:dump") {
        const n = String(event.message ?? "")
          .split(/\s+/)
          .map(Number)
          .filter(Number.isFinite);
        if (n.length >= 6) {
          const [x1, y1, z1, x2, y2, z2] = n;
          const dim = world.getDimension("minecraft:overworld");
          const lines = [];
          for (let y = y1; y <= y2; y++) {
            const layer = [];
            for (let z = z1; z <= z2; z++) {
              for (let x = x1; x <= x2; x++) {
                const id = dim.getBlock({ x, y, z })?.typeId;
                if (id && id !== "minecraft:air") {
                  let extra = "";
                  if (id === "minecraft:piston" || id === "minecraft:sticky_piston" || id === "minecraft:observer" || id === "minecraft:repeater" || id === "minecraft:redstone_wire" || id === "minecraft:lever" || id === "minecraft:unpowered_repeater" || id === "minecraft:powered_repeater") {
                    try {
                      extra = JSON.stringify(dim.getBlock({ x, y, z }).permutation.getAllStates());
                    } catch {
                      /* ignore */
                    }
                  }
                  layer.push(`${x},${y},${z}=${id.replace("minecraft:", "")}${extra}`);
                }
              }
            }
            if (layer.length) lines.push(`y${y}: ${layer.join(" ")}`);
          }
          log(`dump:\n${lines.join("\n")}`);
        }
      }
      if (event.id === "utils:map") {
        const nums = String(event.message ?? "")
          .split(/\s+/)
          .map((n) => Number(n))
          .filter((n) => Number.isFinite(n));
        const [cx, cy, cz] = nums.length >= 3 ? nums : [-460, 80, 1130];
        const r = 9;
        const dim = world.getDimension("minecraft:overworld");
        const sym = (id) => {
          if (id === "minecraft:air") return ".";
          if (id === "minecraft:water" || id === "minecraft:flowing_water") return "~";
          if (id === "minecraft:kelp") return "K";
          if (id === "minecraft:piston") return "P";
          if (id === "minecraft:sticky_piston") return "S";
          if (id === "minecraft:observer") return "O";
          if (id === "minecraft:hopper") return "H";
          if (id === "minecraft:glass") return "G";
          if (id === "minecraft:glass_pane") return "|";
          if (id === "minecraft:smoker") return "M";
          if (id === "minecraft:redstone_wire") return "r";
          if (id === "minecraft:redstone_block") return "R";
          if (id === "minecraft:redstone_torch") return "t";
          if (id === "minecraft:stone") return " ";
          return "?";
        };
        for (let y = cy - 3; y <= cy + 6; y++) {
          let rows = "";
          let hasFeature = false;
          for (let z = cz - r; z <= cz + r; z++) {
            let line = "";
            for (let x = cx - r; x <= cx + r; x++) {
              let ch = " ";
              try {
                const b = dim.getBlock({ x, y, z });
                if (b) ch = sym(b.typeId);
              } catch {
                ch = "!";
              }
              if (ch !== "." && ch !== " ") hasFeature = true;
              line += ch;
            }
            rows += `\n${line}`;
          }
          if (hasFeature) log(`map y=${y} x=${cx - r}..${cx + r} z=${cz - r}..${cz + r}:${rows}`);
        }
      }
      if (event.id === "utils:scan") {
        const nums = String(event.message ?? "")
          .split(/\s+/)
          .map((n) => Number(n))
          .filter((n) => Number.isFinite(n));
        const [cx, cy, cz] = nums.length >= 3 ? nums : [-264, 69, 1160];
        const r = nums.length >= 4 ? Math.min(64, nums[3]) : 8;
        const dim = world.getDimension("minecraft:overworld");
        const counts = {};
        let kelpInfo = "";
        const waterYs = {};
        for (let x = cx - r; x <= cx + r; x++) {
          for (let z = cz - r; z <= cz + r; z++) {
            for (let y = cy - 6; y <= cy + 10; y++) {
              try {
                const b = dim.getBlock({ x, y, z });
                if (!b) continue;
                const id = b.typeId;
                counts[id] = (counts[id] ?? 0) + 1;
                if (id === "minecraft:water" || id === "minecraft:flowing_water") {
                  const key = `${x},${y},${z}`;
                  if (Object.keys(waterYs).length < 40) waterYs[key] = true;
                }
                if ((id === "minecraft:kelp" || id === "minecraft:seagrass") && kelpInfo.length < 400) {
                  const st = JSON.stringify(b.permutation.getAllStates());
                  kelpInfo += ` (${x},${y},${z}) ${st}`;
                }
              } catch {
                /* ignore */
              }
            }
          }
        }
        const top = Object.entries(counts)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 14)
          .map(([k, v]) => `${k}:${v}`)
          .join(", ");
        log(`scan ${cx},${cy},${cz}: ${top}`);
        log(`scan kelp blocks:${kelpInfo || " none"}`);
        log(`scan water sample: ${Object.keys(waterYs).slice(0, 30).join(" | ") || "none"}`);
      }
      if (event.id === "utils:diag") {
        const avg = secDeltas.length ? Math.round(secDeltas.reduce((a, b) => a + b, 0) / secDeltas.length) : 0;
        const max = secDeltas.length ? Math.max(...secDeltas) : 0;
        log(`tick pacing: avg ${avg} ms/sec, worst ${max} ms (1000 = perfect 20 TPS)`);
        for (const p of world.getAllPlayers()) {
          const counts = {};
          try {
            for (const e of p.dimension.getEntities({ location: p.location, maxDistance: 32 })) {
              counts[e.typeId] = (counts[e.typeId] ?? 0) + 1;
            }
          } catch {
            /* ignore */
          }
          const top = Object.entries(counts)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 8)
            .map(([k, v]) => `${k}:${v}`)
            .join(", ");
          let wornInfo = "";
          try {
            const eq = p.getComponent("minecraft:equippable");
            const chest = eq?.getEquipment("Chest")?.typeId ?? "none";
            const nv = p.getEffect("night_vision");
            wornInfo = ` chest=${chest} nv=${nv ? nv.duration : 0} flying=${!!p.isFlying}`;
          } catch {
            /* ignore */
          }
          log(`diag ${p.name} at ${Math.floor(p.location.x)},${Math.floor(p.location.y)},${Math.floor(p.location.z)}${wornInfo} entities(32): ${top}`);
        }
      }
      if (event.id !== "utils:boxinfo") return;
      for (const p of world.getAllPlayers()) {
        const cfg = getCfg(p);
        log(
          `cfg ${p.name}: view=${getView(p)} placed=${!!boxEntity(p)} collector=${cfg.collector} deleteUnmatched=${cfg.deleteUnmatched} ignore=[${cfg.ignore.join(", ")}] max=${JSON.stringify(cfg.max)} groups=[${cfg.groups.map((g) => `${g.name}:${g.preset}`).join(", ")}]`,
        );
      }
    } catch {
      /* ignore */
    }
  });
}
