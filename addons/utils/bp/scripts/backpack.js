import { EnchantmentTypes, EquipmentSlot, ItemStack, system, world } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";
import { IDS } from "./config.js";
import { applyPickup, defaultConfig, groupOf, inGroup, presetLabel, prettyId } from "./boxdata.js";

// ---------------------------------------------------------------------------
// Aether Backpack
//
// Wearable chest item that doubles as the Aether jetpack (flight.js checks the
// same chest slot) and as a lamp (lantern.js gives night vision while worn).
// Storage is virtual and unlimited: a JSON count map in a player dynamic
// property, viewed through group pages (27 per page), rules shared with the
// Storage Box presets (group / ignore / max / delete unmatched).
// ---------------------------------------------------------------------------

const ITEMS = "ut_bp_items";
const CFG = "ut_bp_cfg";
const VIEW = "ut_bp_view";
const PAGE = "ut_bp_page";
const SORT = "ut_bp_sort";

// Bedrock caps one string dynamic property at 32,767 bytes (UTF-8). Item ids
// are ASCII so string length == byte length; keep a safety margin so a save
// never throws and silently drops the whole backpack.
const MAX_ITEMS_JSON = 30000;

export function isWearingBackpack(player) {
  try {
    return (
      player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Chest)?.typeId ===
      IDS.backpack
    );
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Item keys
//
// A plain item is keyed by its type id, so old saves keep working. Items that
// differ by name, lore, damage or enchantments carry a "@{...}" suffix: two
// stacks only share a key when they are identical, so nothing is silently
// merged or downgraded, and non-stackable items are still stored as a count of
// identical pieces.
// ---------------------------------------------------------------------------

export function typeOfKey(key) {
  const s = String(key);
  const at = s.indexOf("@");
  return at < 0 ? s : s.slice(0, at);
}

function parseKey(key) {
  const s = String(key);
  const at = s.indexOf("@");
  if (at < 0) return { typeId: s, meta: null };
  try {
    const meta = JSON.parse(s.slice(at + 1));
    return { typeId: s.slice(0, at), meta: meta && typeof meta === "object" ? meta : null };
  } catch {
    return { typeId: s.slice(0, at), meta: null };
  }
}

export function keyOfStack(stack) {
  const meta = {};
  try {
    if (stack.nameTag) meta.n = String(stack.nameTag);
  } catch {
    /* ignore */
  }
  try {
    const lore = stack.getLore?.() ?? [];
    if (lore.length) meta.l = lore.map(String);
  } catch {
    /* ignore */
  }
  try {
    const dur = stack.getComponent?.("minecraft:durability");
    if (dur && dur.damage > 0) meta.d = Math.round(dur.damage);
  } catch {
    /* ignore */
  }
  try {
    const list = stack.getComponent?.("minecraft:enchantable")?.getEnchantments?.() ?? [];
    if (list.length) {
      const e = {};
      for (const x of [...list].sort((a, b) => String(a?.type?.id).localeCompare(String(b?.type?.id)))) {
        const id = typeof x.type === "string" ? x.type : x.type?.id;
        if (id) e[id] = x.level;
      }
      if (Object.keys(e).length) meta.e = e;
    }
  } catch {
    /* ignore */
  }
  // fixed field order keeps the JSON canonical (identical items hash the same)
  const ordered = {};
  if (meta.n !== undefined) ordered.n = meta.n;
  if (meta.l !== undefined) ordered.l = meta.l;
  if (meta.d !== undefined) ordered.d = meta.d;
  if (meta.e !== undefined) ordered.e = meta.e;
  return Object.keys(ordered).length ? `${stack.typeId}@${JSON.stringify(ordered)}` : stack.typeId;
}

function buildStack(key, amount) {
  const { typeId, meta } = parseKey(key);
  const stack = new ItemStack(typeId, amount);
  if (!meta) return stack;
  try {
    if (meta.n) stack.nameTag = meta.n;
  } catch {
    /* ignore */
  }
  try {
    if (Array.isArray(meta.l) && meta.l.length) stack.setLore(meta.l);
  } catch {
    /* ignore */
  }
  try {
    if (meta.d > 0) {
      const dur = stack.getComponent("minecraft:durability");
      if (dur) dur.damage = Math.max(1, Math.min(meta.d, Math.max(1, dur.maxDurability - 1)));
    }
  } catch {
    /* ignore */
  }
  try {
    if (meta.e) {
      const ench = stack.getComponent("minecraft:enchantable");
      for (const [id, level] of Object.entries(meta.e)) {
        const type = EnchantmentTypes.get(id);
        if (type) ench?.addEnchantment({ type, level: Number(level) || 1 });
      }
    }
  } catch {
    /* ignore */
  }
  return stack;
}

export function labelOfKey(key) {
  const { typeId, meta } = parseKey(key);
  const base = prettyId(typeId);
  if (!meta) return base;
  let out = meta.n ? `${meta.n} (${base})` : base;
  if (meta.e) {
    const parts = Object.entries(meta.e)
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
      .map(([id, lv]) => `${prettyId(String(id))} ${lv}`);
    if (parts.length) out += ` [${parts.join(", ")}]`;
  }
  if (meta.d) out += ` (dmg ${meta.d})`;
  return out;
}

function getCounts(player) {
  try {
    const raw = player.getDynamicProperty(ITEMS);
    if (typeof raw === "string" && raw.length > 1) {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === "object") {
        // legacy / hand-edited data can hold strings, zeros or negatives;
        // keep only finite positive whole counts so totals stay numeric
        const out = {};
        for (const [id, n] of Object.entries(obj)) {
          const v = Math.floor(Number(n));
          if (id && Number.isFinite(v) && v > 0) out[id] = v;
        }
        return out;
      }
    }
  } catch {
    /* ignore */
  }
  return {};
}

function saveCounts(player, counts) {
  try {
    const json = JSON.stringify(counts);
    if (json.length > MAX_ITEMS_JSON) {
      player?.sendMessage("\u00a7cBackpack storage is full - nothing was saved");
      return false;
    }
    player.setDynamicProperty(ITEMS, json);
    return true;
  } catch (err) {
    try {
      player?.sendMessage(`\u00a7cCould not save the backpack: ${err}`);
    } catch {
      /* ignore */
    }
    return false;
  }
}

function heldItem(player) {
  try {
    return player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand);
  } catch {
    return undefined;
  }
}

function getCfg(player) {
  try {
    const raw = player.getDynamicProperty(CFG);
    if (typeof raw === "string") {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.groups)) {
        // older saves may predate a field (ignore / max); normalise so the
        // menus and the pickup rule never read undefined
        parsed.collector = parsed.collector !== false;
        parsed.deleteUnmatched = !!parsed.deleteUnmatched;
        parsed.ignore = Array.isArray(parsed.ignore) ? parsed.ignore.filter((x) => typeof x === "string") : [];
        parsed.max = parsed.max && typeof parsed.max === "object" ? parsed.max : {};
        for (const g of parsed.groups) {
          if (g.preset === "mobdrops" || g.name === "Mob drops") {
            g.preset = "misc";
            g.name = "Misc";
          }
        }
        for (const g of defaultConfig().groups) {
          if (!parsed.groups.some((x) => x.name === g.name || x.preset === g.preset)) parsed.groups.push(g);
        }
        return parsed;
      }
    }
  } catch {
    /* ignore */
  }
  return defaultConfig();
}

function saveCfg(player, cfg) {
  try {
    player.setDynamicProperty(CFG, JSON.stringify(cfg));
  } catch {
    /* ignore */
  }
}

function getView(player) {
  const v = player.getDynamicProperty(VIEW);
  return typeof v === "string" && v ? v : "all";
}

function setView(player, v) {
  player.setDynamicProperty(VIEW, v);
}

function getPage(player) {
  const p = player.getDynamicProperty(PAGE);
  return typeof p === "number" && p >= 0 ? p : 0;
}

function setPage(player, p) {
  player.setDynamicProperty(PAGE, Math.max(0, p));
}

const SORTS = [
  { id: "name_asc", label: "Name A-Z" },
  { id: "name_desc", label: "Name Z-A" },
  { id: "count_desc", label: "Count high-low" },
  { id: "count_asc", label: "Count low-high" },
];

function getSort(player) {
  const id = player.getDynamicProperty(SORT);
  return SORTS.find((s) => s.id === id) ?? SORTS[0];
}

function sortRows(rows, sortId) {
  const name = (k) => labelOfKey(k);
  const byId = (a, b) => a[0].localeCompare(b[0]);
  if (sortId === "name_desc") return rows.sort((a, b) => name(b[0]).localeCompare(name(a[0])) || byId(a, b));
  if (sortId === "count_desc") return rows.sort((a, b) => b[1] - a[1] || byId(a, b));
  if (sortId === "count_asc") return rows.sort((a, b) => a[1] - b[1] || byId(a, b));
  return rows.sort((a, b) => name(a[0]).localeCompare(name(b[0])) || byId(a, b));
}

function matchesView(id, cfg, view) {
  if (view === "all") return true;
  const g = cfg.groups.find((x) => x.name === view);
  return g ? inGroup(typeOfKey(id), g) : true;
}

function summary(player, cfg) {
  const counts = getCounts(player);
  let types = 0;
  let total = 0;
  for (const [id, n] of Object.entries(counts)) {
    if (!n) continue;
    types++;
    total += n;
  }
  const caps = Object.keys(cfg.max ?? {}).length;
  return `${types} item types, ${total} items${caps ? ` | ${caps} cap${caps === 1 ? "" : "s"}` : ""}`;
}

async function pageMenu(player) {
  const cfg = getCfg(player);
  const view = getView(player);
  const counts = getCounts(player);
  const sort = getSort(player);
  const rows = sortRows(
    Object.entries(counts).filter(([id, n]) => n > 0 && matchesView(id, cfg, view)),
    sort.id,
  );
  const perPage = 27;
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  let page = Math.min(getPage(player), pages - 1);
  setPage(player, page);
  const slice = rows.slice(page * perPage, (page + 1) * perPage);

  const body = `${summary(player, cfg)}\nPage ${page + 1}/${pages}`;
  const form = new ActionFormData()
    .title(`Backpack - ${view === "all" ? "All items" : view}`)
    .body(rows.length === 0 ? `${body}\n\u00a77No items yet - pick items up while wearing the backpack` : body);
  form.button(`Sort: ${sort.label}`);
  for (const [id, n] of slice) form.button(`${labelOfKey(id)} x${n}`);
  if (page > 0) form.button("<< Previous page");
  if (page < pages - 1) form.button("Next page >>");
  form.button("Back to groups");

  const res = await form.show(player);
  if (res.canceled) return;
  let idx = res.selection;
  if (idx === 0) {
    const cur = SORTS.findIndex((s) => s.id === sort.id);
    player.setDynamicProperty(SORT, SORTS[(cur + 1) % SORTS.length].id);
    setPage(player, 0);
    return pageMenu(player);
  }
  idx -= 1;
  if (idx < slice.length) {
    withdraw(player, slice[idx][0]);
    return pageMenu(player);
  }
  idx -= slice.length;
  if (page > 0) {
    if (idx === 0) {
      setPage(player, page - 1);
      return pageMenu(player);
    }
    idx--;
  }
  if (page < pages - 1) {
    if (idx === 0) {
      setPage(player, page + 1);
      return pageMenu(player);
    }
    idx--;
  }
  return groupMenu(player);
}

function withdraw(player, key) {
  try {
    const counts = getCounts(player);
    const have = counts[key] ?? 0;
    if (have <= 0) return;
    const { typeId } = parseKey(key);
    let max = 64;
    try {
      max = new ItemStack(typeId, 1).maxAmount || 64;
    } catch {
      /* ignore */
    }
    const take = Math.min(have, max);
    const inv = player.getComponent("minecraft:inventory")?.container;
    let left = take;
    try {
      // Container.addItem returns undefined when everything fits
      left = inv?.addItem(buildStack(key, take))?.amount ?? 0;
    } catch {
      left = take;
    }
    const moved = take - left;
    if (moved > 0) {
      counts[key] = have - moved;
      if (counts[key] <= 0) delete counts[key];
      saveCounts(player, counts);
      player.sendMessage(`\u00a7aTook \u00a7f${labelOfKey(key)} x${moved}\u00a7a`);
    } else {
      player.sendMessage("\u00a7eInventory full");
    }
  } catch {
    /* ignore */
  }
}

async function groupsMenu(player) {
  const cfg = getCfg(player);
  const form = new ActionFormData()
    .title("Backpack - Groups")
    .body(`Groups are the view filter and what the backpack collects.\n\n${cfg.groups.map((g) => `- ${g.name} (${presetLabel(g.preset)})${g.items?.length ? ` +${g.items.length}` : ""}`).join("\n")}`)
    .button("New group")
    .button("Add held item to group")
    .button("Back");
  const res = await form.show(player);
  if (res.canceled || res.selection === 2) return settingsMenu(player);
  if (res.selection === 1) {
    const held = heldItem(player);
    if (!held || held.typeId === IDS.backpack) {
      player.sendMessage("\u00a7eHold the item you want to add to a group first");
      return settingsMenu(player);
    }
    const pick = new ActionFormData().title("Add held item to group").body(`Item: \u00a7f${prettyId(held.typeId)}`);
    for (const g of cfg.groups) pick.button(g.name);
    pick.button("Back");
    const pres = await pick.show(player);
    if (pres.canceled || pres.selection >= cfg.groups.length) return settingsMenu(player);
    const g = cfg.groups[pres.selection];
    g.items = Array.isArray(g.items) ? g.items : [];
    if (inGroup(held.typeId, g)) {
      player.sendMessage(`\u00a7e${prettyId(held.typeId)} is already in \u00a7f${g.name}`);
    } else {
      g.items.push(held.typeId);
      saveCfg(player, cfg);
      player.sendMessage(`\u00a7aAdded \u00a7f${prettyId(held.typeId)}\u00a7a to group \u00a7f${g.name}`);
    }
    return settingsMenu(player);
  }
  const modal = new ModalFormData()
    .title("New group")
    .textField("Group name", "e.g. Building")
    .dropdown("Base rule", ["Custom (add items from hand)", "All items", "Wood", "Gems", "Ores", "Food", "Misc", "Build / Redstone", "Tools", "Blocks"], 0);
  const res2 = await modal.show(player);
  if (!res2.canceled) {
    const values = res2.formValues ?? [];
    const name = String(values[0] ?? "").trim();
    const preset = ["custom", "all", "wood", "gems", "ores", "food", "misc", "build", "tools", "blocks"][Number(values[1]) ?? 0] ?? "custom";
    if (name && !cfg.groups.some((g) => g.name === name)) {
      cfg.groups.push({ name, preset, items: [] });
      saveCfg(player, cfg);
      player.sendMessage(`\u00a7aGroup "${name}" added (${presetLabel(preset)})`);
    } else if (!name) {
      player.sendMessage("\u00a7eGroup name is required");
    } else {
      player.sendMessage(`\u00a7eA group named "${name}" already exists`);
    }
  }
  return settingsMenu(player);
}

async function settingsMenu(player) {
  const cfg = getCfg(player);
  const form = new ActionFormData()
    .title("Backpack - Settings")
    .body(summary(player, cfg))
    .button(`Collector: ${cfg.collector ? "ON" : "OFF"}`)
    .button(`Delete unmatched: ${cfg.deleteUnmatched ? "ON" : "OFF"}`)
    .button("Ignore held item")
    .button("Max for held item")
    .button(`Groups (${cfg.groups.length})`)
    .button("Back");
  const res = await form.show(player);
  if (res.canceled || res.selection === 5) return groupMenu(player);
  if (res.selection === 0) cfg.collector = !cfg.collector;
  if (res.selection === 1) cfg.deleteUnmatched = !cfg.deleteUnmatched;
  if (res.selection === 2) {
    const held = heldItem(player);
    if (!held) {
      player.sendMessage("\u00a7eHold the item you want to ignore first");
      return settingsMenu(player);
    }
    if (held.typeId === IDS.backpack) {
      player.sendMessage("\u00a7eThe backpack itself cannot be ignored");
      return settingsMenu(player);
    }
    if (!cfg.ignore.includes(held.typeId)) {
      cfg.ignore.push(held.typeId);
      saveCfg(player, cfg);
      player.sendMessage(`\u00a7bIgnoring \u00a7f${prettyId(held.typeId)}\u00a7b (it stays in your inventory)`);
    } else {
      player.sendMessage(`\u00a7e${prettyId(held.typeId)} is already ignored`);
    }
    return settingsMenu(player);
  }
  if (res.selection === 3) {
    const held = heldItem(player);
    if (!held) {
      player.sendMessage("\u00a7eHold the item you want to cap first");
      return settingsMenu(player);
    }
    if (held.typeId === IDS.backpack) {
      player.sendMessage("\u00a7eThe backpack itself cannot be capped");
      return settingsMenu(player);
    }
    const modal = new ModalFormData()
      .title(`Max: ${prettyId(held.typeId)}`)
      .textField("Max kept in the backpack (blank = no limit)", "e.g. 256", String(cfg.max?.[held.typeId] ?? ""));
    const mres = await modal.show(player);
    if (!mres.canceled) {
      const raw = String((mres.formValues ?? [""])[0] ?? "").trim();
      cfg.max = cfg.max ?? {};
      if (raw === "") {
        delete cfg.max[held.typeId];
        saveCfg(player, cfg);
        player.sendMessage(`\u00a7bNo cap for \u00a7f${prettyId(held.typeId)}`);
      } else if (/^\d+$/.test(raw) && Number(raw) > 0) {
        cfg.max[held.typeId] = Number(raw);
        saveCfg(player, cfg);
        player.sendMessage(`\u00a7bKeeping at most \u00a7f${cfg.max[held.typeId]}\u00a7b ${prettyId(held.typeId)}`);
      } else {
        // a 0 or garbage cap would silently delete every pickup of that item
        player.sendMessage("\u00a7cEnter a whole number of 1 or more, or leave blank for no limit");
      }
    }
    return settingsMenu(player);
  }
  if (res.selection === 4) return groupsMenu(player);
  saveCfg(player, cfg);
  return settingsMenu(player);
}

async function groupMenu(player) {
  const cfg = getCfg(player);
  const active = getView(player);
  const form = new ActionFormData()
    .title("Backpack")
    .body(`${summary(player, cfg)}\n\u00a7eActive group: \u00a7f${active === "all" ? "All items" : active}`);
  form.button(`All items${active === "all" ? "  \u00a7a(active)" : ""}`);
  for (const g of cfg.groups) form.button(`${g.name}${active === g.name ? "  \u00a7a(active)" : ""}`);
  form.button("Settings");
  form.button("Close");
  const res = await form.show(player);
  if (res.canceled) return;
  const settingsIndex = 1 + cfg.groups.length;
  if (res.selection === settingsIndex + 1) return;
  if (res.selection === settingsIndex) return settingsMenu(player);
  const view = res.selection === 0 ? "all" : cfg.groups[res.selection - 1]?.name;
  if (!view) return;
  setView(player, view);
  setPage(player, 0);
  return pageMenu(player);
}

function openBackpackMenu(player) {
  system.run(() => {
    groupMenu(player).catch((err) => {
      try {
        console.warn(`[backpack] menu failed: ${err}`);
      } catch {
        /* ignore */
      }
    });
  });
}

function onPickup(event) {
  try {
    const player = event.entity;
    if (!player || player.typeId !== "minecraft:player") return;
    if (!isWearingBackpack(player)) return;
    if (event.item?.typeId !== "minecraft:item") return;
    const stack = event.item.getComponent("minecraft:item")?.itemStack;
    if (!stack) return;

    const cfg = getCfg(player);
    const counts = getCounts(player);
    // rules (group / ignore / cap) are per item type, storage keys per variant
    const totals = {};
    for (const [k, n] of Object.entries(counts)) {
      const t = typeOfKey(k);
      totals[t] = (totals[t] ?? 0) + n;
    }
    const decision = applyPickup({ items: totals }, cfg, stack.typeId, stack.amount);
    if (decision.pass > 0) return;

    const itemEntityId = event.item.id;
    const typeId = stack.typeId;
    const key = keyOfStack(stack);
    const store = decision.store;
    const destroy = decision.destroy;
    // over the cap: pass the whole pickup to the player's inventory instead of
    // destroying it (nothing is deleted unless deleteUnmatched says so)
    if (destroy > 0 && groupOf(typeId, cfg)) {
      try {
        player.sendMessage(
          `\u00a7eBackpack cap reached for \u00a7f${prettyId(typeId)}\u00a7e (cap \u00a7f${cfg.max?.[typeId] ?? 0}\u00a7e) - left in your inventory`,
        );
      } catch {
        /* ignore */
      }
      return;
    }
    // refuse to start a store that would not fit in the dynamic property
    if (store > 0) {
      const projected = { ...counts, [key]: (counts[key] ?? 0) + store };
      if (JSON.stringify(projected).length > MAX_ITEMS_JSON) {
        try {
          player.sendMessage("\u00a7cBackpack storage is full - item left in your inventory");
        } catch {
          /* ignore */
        }
        return;
      }
    }
    event.cancel = true;
    system.run(() => {
      try {
        const ent = world.getEntity(itemEntityId);
        if (destroy > 0 || !ent) {
          try {
            ent?.remove();
          } catch {
            /* ignore */
          }
        } else {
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
          const c = getCounts(player);
          c[key] = (c[key] ?? 0) + store;
          saveCounts(player, c);
        }
      } catch (err) {
        try {
          console.warn(`[backpack] pickup apply failed: ${err}`);
        } catch {
          /* ignore */
        }
      }
    });
  } catch (err) {
    try {
      console.warn(`[backpack] pickup hook failed: ${err}`);
    } catch {
      /* ignore */
    }
  }
}

export function initBackpack() {
  world.beforeEvents.entityItemPickup?.subscribe((event) => {
    try {
      onPickup(event);
    } catch {
      /* ignore */
    }
  });

  // Open: sneak + interact on a block with an empty hand while wearing it.
  world.afterEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player || !player.isSneaking) return;
      if (!isWearingBackpack(player)) return;
      if (event.itemStack) return;
      openBackpackMenu(player);
    } catch {
      /* ignore */
    }
  });

  // Also open with /scriptevent utils:backpack
  system.afterEvents.scriptEventReceive.subscribe((event) => {
    try {
      if (event.id === "utils:bpinfo") {
        for (const p of world.getAllPlayers()) {
          const counts = getCounts(p);
          const cfg = getCfg(p);
          const stacks = Object.entries(counts).filter(([, n]) => n > 0);
          try {
            console.log(
              `[backpack] info ${p.name}: worn=${isWearingBackpack(p)} view=${getView(p)} page=${getPage(p)} types=${stacks.length} total=${stacks.reduce((s, [, n]) => s + n, 0)} collector=${cfg.collector} deleteUnmatched=${cfg.deleteUnmatched} groups=${cfg.groups.length} top=${stacks
                .sort((a, b) => b[1] - a[1])
                .slice(0, 6)
                .map(([k, v]) => `${labelOfKey(k)}:${v}`)
                .join(", ")}`,
            );
          } catch {
            /* ignore */
          }
        }
        return;
      }
      if (event.id !== "utils:backpack") return;
      const player =
        event.initiator?.typeId === "minecraft:player" ? event.initiator : world.getAllPlayers()[0];
      if (player && isWearingBackpack(player)) openBackpackMenu(player);
    } catch {
      /* ignore */
    }
  });
}
