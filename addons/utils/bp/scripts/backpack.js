import { EquipmentSlot, ItemStack, system, world } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { IDS } from "./config.js";
import { applyPickup, defaultConfig, inGroup, presetLabel, prettyId } from "./boxdata.js";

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

function getCounts(player) {
  try {
    const raw = player.getDynamicProperty(ITEMS);
    if (typeof raw === "string" && raw.length > 1) {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === "object") return obj;
    }
  } catch {
    /* ignore */
  }
  return {};
}

function saveCounts(player, counts) {
  try {
    player.setDynamicProperty(ITEMS, JSON.stringify(counts));
  } catch {
    /* ignore */
  }
}

function getCfg(player) {
  try {
    const raw = player.getDynamicProperty(CFG);
    if (typeof raw === "string") {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.groups)) {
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

function matchesView(id, cfg, view) {
  if (view === "all") return true;
  const g = cfg.groups.find((x) => x.name === view);
  return g ? inGroup(id, g) : true;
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
  return `${types} item types, ${total} items | view: ${getView(player) === "all" ? "All items" : getView(player)} | 27 slots per page`;
}

async function pageMenu(player) {
  const cfg = getCfg(player);
  const view = getView(player);
  const counts = getCounts(player);
  const rows = Object.entries(counts)
    .filter(([id, n]) => n > 0 && matchesView(id, cfg, view))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const perPage = 27;
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  let page = Math.min(getPage(player), pages - 1);
  setPage(player, page);
  const slice = rows.slice(page * perPage, (page + 1) * perPage);

  const form = new ActionFormData()
    .title(`Backpack - ${view === "all" ? "All items" : view}`)
    .body(`${summary(player, cfg)}\nPage ${page + 1}/${pages}`);
  for (const [id, n] of slice) form.button(`${prettyId(id)} x${n}`);
  if (page > 0) form.button("<< Previous page");
  if (page < pages - 1) form.button("Next page >>");
  form.button("Back to groups");

  const res = await form.show(player);
  if (res.canceled) return;
  let idx = res.selection;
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

function withdraw(player, typeId) {
  try {
    const counts = getCounts(player);
    const have = counts[typeId] ?? 0;
    if (have <= 0) return;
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
      left = inv?.addItem(new ItemStack(typeId, take))?.amount ?? 0;
    } catch {
      left = take;
    }
    const moved = take - left;
    if (moved > 0) {
      counts[typeId] = have - moved;
      if (counts[typeId] <= 0) delete counts[typeId];
      saveCounts(player, counts);
      player.sendMessage(`\u00a7aTook \u00a7f${prettyId(typeId)} x${moved}\u00a7a`);
    } else {
      player.sendMessage("\u00a7eInventory full");
    }
  } catch {
    /* ignore */
  }
}

async function settingsMenu(player) {
  const cfg = getCfg(player);
  const form = new ActionFormData()
    .title("Backpack - Settings")
    .body(summary(player, cfg))
    .button(`Collector: ${cfg.collector ? "ON" : "OFF"}`)
    .button(`Delete unmatched: ${cfg.deleteUnmatched ? "ON" : "OFF"}`)
    .button("Back");
  const res = await form.show(player);
  if (res.canceled || res.selection === 2) return groupMenu(player);
  if (res.selection === 0) cfg.collector = !cfg.collector;
  if (res.selection === 1) cfg.deleteUnmatched = !cfg.deleteUnmatched;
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
          c[typeId] = (c[typeId] ?? 0) + store;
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
                .map(([k, v]) => `${k}:${v}`)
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
