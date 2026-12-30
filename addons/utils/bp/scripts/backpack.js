import { EnchantmentTypes, EquipmentSlot, ItemStack, system, world } from "@minecraft/server";
import { ActionFormData, CustomForm, ModalFormData } from "@minecraft/server-ui";
import { IDS } from "./config.js";
import { CATALOG } from "./catalog.js";
import { ChestForm } from "./chestform.js";
import { iconFor, FALLBACK as FALLBACK_ICON } from "./icons.js";
import { applyPickup, defaultConfig, groupOf, inGroup, matchPreset, presetLabel, prettyId } from "./boxdata.js";

// ---------------------------------------------------------------------------
// Aether Backpack
//
// Wearable chest item that doubles as the Aether jetpack (flight.js checks the
// same chest slot) and as a lamp (lantern.js gives night vision while worn).
//
// Two separate screens:
//   Backpack  - what it holds (chest form view + withdraw), 60 slots per page,
//               one slot = at most 64 items (like a real inventory)
//   Rules     - what it collects: chest form grids per group (60 per page,
//               270 items max) plus a catalogue picker. Settings are always
//               on: collector true, never auto-delete, caps enforced with the
//               overflow left in the player's inventory.
//
// Storage budget: Bedrock allows 32,767 bytes per string dynamic property and
// 128 KB in total per player. Contents are therefore hash-sharded across 12
// properties (ut_bp_items_0..11) and capped at CONTENT_BUDGET bytes overall;
// rules are stored as a preset + sparse exceptions per group, so a
// preset-filled group costs no storage at all.
// ---------------------------------------------------------------------------

const ITEMS = "ut_bp_items"; // legacy single-property store (migrated on read)
const ITEM_SHARD_PREFIX = "ut_bp_items_";
const SHARDS = 12;
const RULE_PREFIX = "ut_bp_rule_"; // + group index
const CFG = "ut_bp_cfg";
const VIEW = "ut_bp_view";
const PAGE = "ut_bp_page";
const SORT = "ut_bp_sort";

// Bedrock caps one string dynamic property at 32,767 bytes (UTF-8). Item ids
// are ASCII so string length == byte length; keep a safety margin so a save
// never throws and silently drops the whole shard.
const MAX_ITEMS_JSON = 30000;
// Self-imposed share of the 128 KB per-player dynamic property budget.
const CONTENT_BUDGET = 90000;

const PER_PAGE = 27; // legacy list fallback (pageMenuList) only
const MAX_RULES = 270; // 60 item slots x 5 pages per group

// Chest layouts (utils/rp/ui/chest_server_form.json turns the form into a real
// chest screen, see chestform.js). The 76 layout is used by the storage view,
// the rules grid and the rules picker.
const CHEST_SLOTS = 76;
const TAB_ICONS = {
  wood: "minecraft:oak_log",
  ore: "minecraft:diamond_ore",
  food: "minecraft:bread",
  misc: "minecraft:rotten_flesh",
  build: "minecraft:hopper",
  tools: "minecraft:iron_pickaxe",
  blocks: "minecraft:stone",
};
const CHEST_PAGE = 60; // item slots per page (12 wide x 5 rows)
const SLOT_STACK = 64; // items one storage slot can hold
const SIDEBAR_START = 60; // 9 view tabs (60..68) + cog (69)
const SLOT_COG = 69; // rules root (All items) or the active group's rules
const SLOT_PREV = 70;
const SLOT_SORT = 71;
const SLOT_SEARCH = 72;
const SLOT_PAGE = 73;
const SLOT_NEXT = 74;
// resource pack that owns the fallback icon (textures/ui/bp_unknown_item.png)
const ICON_PACK = "3f678caa-a8ac-406d-a665-ff99fa6aa528";
const ICON_BACK = "textures/ui/bp_back.png";
const ICON_SEARCH = iconFor("minecraft:spyglass");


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
    if (player.getDynamicProperty(ITEMS) !== undefined) migrateLegacy(player);
  } catch {
    /* ignore */
  }
  const out = {};
  for (let i = 0; i < SHARDS; i++) Object.assign(out, readShard(player, i));
  return out;
}

function parseCounts(raw) {
  const out = {};
  if (typeof raw === "string" && raw.length > 1) {
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === "object") {
        // legacy / hand-edited data can hold strings, zeros or negatives;
        // keep only finite positive whole counts so totals stay numeric
        for (const [id, n] of Object.entries(obj)) {
          const v = Math.floor(Number(n));
          if (id && Number.isFinite(v) && v > 0) out[id] = v;
        }
      }
    } catch {
      /* ignore */
    }
  }
  return out;
}

// FNV-1a: same key always lands in the same shard, so a pickup only reads and
// writes one property instead of the whole backpack.
function bucketOf(key) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % SHARDS;
}

function readShard(player, i) {
  try {
    return parseCounts(player.getDynamicProperty(ITEM_SHARD_PREFIX + i));
  } catch {
    return {};
  }
}

function writeShard(player, i, obj) {
  const json = JSON.stringify(obj);
  if (json.length > MAX_ITEMS_JSON) return false;
  if (!Object.keys(obj).length) player.setDynamicProperty(ITEM_SHARD_PREFIX + i, undefined);
  else player.setDynamicProperty(ITEM_SHARD_PREFIX + i, json);
  return true;
}

/** Total bytes this player's dynamic properties use (-1 when unavailable). */
function storageBytes(player) {
  try {
    if (typeof player.getDynamicPropertyTotalByteCount === "function") {
      return player.getDynamicPropertyTotalByteCount();
    }
  } catch {
    /* ignore */
  }
  return -1;
}

/** Would adding n of key fit the shard and the player budget? "" if it would. */
function canStore(player, key, n) {
  try {
    const shard = readShard(player, bucketOf(key));
    const before = JSON.stringify(shard).length;
    const json = JSON.stringify({ ...shard, [key]: (shard[key] ?? 0) + n });
    if (json.length > MAX_ITEMS_JSON) return "shard";
    const total = storageBytes(player);
    if (total >= 0 && total + (json.length - before) > CONTENT_BUDGET) return "budget";
    return "";
  } catch {
    return "error";
  }
}

/** Add to the store. Returns "" on success or the reason it failed. */
function addStored(player, key, n) {
  try {
    const reason = canStore(player, key, n);
    if (reason) return reason;
    const b = bucketOf(key);
    const shard = readShard(player, b);
    shard[key] = (shard[key] ?? 0) + n;
    player.setDynamicProperty(ITEM_SHARD_PREFIX + b, JSON.stringify(shard));
    return "";
  } catch {
    return "error";
  }
}

/** Move a legacy single-property blob into the shards, once, merging with
 * whatever is already in the shards (pickups can land there first). */
function migrateLegacy(player) {
  try {
    const raw = player.getDynamicProperty(ITEMS);
    if (raw === undefined) return;
    const legacy = parseCounts(raw);
    const add = Array.from({ length: SHARDS }, () => ({}));
    for (const [key, n] of Object.entries(legacy)) {
      const s = add[bucketOf(key)];
      s[key] = (s[key] ?? 0) + n;
    }
    let ok = true;
    for (let i = 0; i < SHARDS; i++) {
      const keys = Object.keys(add[i]);
      if (!keys.length) continue;
      const cur = readShard(player, i);
      for (const key of keys) cur[key] = Math.max(cur[key] ?? 0, add[i][key]);
      if (!writeShard(player, i, cur)) ok = false;
    }
    if (ok) player.setDynamicProperty(ITEMS, undefined);
    else player?.sendMessage("\u00a7cBackpack storage could not be migrated - using the old data");
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Rules: a group is a preset plus sparse exceptions, so a group filled by its
// preset costs no storage at all. Only hand edits (add / remove) are saved,
// one small property per group: ut_bp_rule_<index> = { a: [added], r: [removed] }.
// ---------------------------------------------------------------------------

function rulesOf(player, index) {
  try {
    const raw = player.getDynamicProperty(RULE_PREFIX + index);
    if (typeof raw === "string") {
      const obj = JSON.parse(raw);
      const a = Array.isArray(obj?.a) ? obj.a.filter((x) => typeof x === "string") : [];
      const r = Array.isArray(obj?.r) ? obj.r.filter((x) => typeof x === "string") : [];
      return { a: [...new Set(a)], r: [...new Set(r)] };
    }
  } catch {
    /* ignore */
  }
  return { a: [], r: [] };
}

function saveRules(player, index, rules) {
  try {
    if (!rules.a.length && !rules.r.length) {
      player.setDynamicProperty(RULE_PREFIX + index, undefined);
      return true;
    }
    const json = JSON.stringify({ a: rules.a, r: rules.r });
    if (json.length > MAX_ITEMS_JSON) {
      player.sendMessage("\u00a7cThis group's rule list is too big to save");
      return false;
    }
    player.setDynamicProperty(RULE_PREFIX + index, JSON.stringify({ a: rules.a, r: rules.r }));
    return true;
  } catch {
    return false;
  }
}

function isRuleMember(group, rules, id) {
  if (rules.a.includes(id)) return true;
  if (rules.r.includes(id)) return false;
  return !!group.preset && group.preset !== "custom" && matchPreset(id, group.preset);
}

const memberCache = new Map();

/** Resolve a group's visible rule list (catalogue order is applied by the UI). */
function effectiveGroup(group, rules) {
  const sig = `${group.preset}|${rules.a.join(",")}|${rules.r.join(",")}`;
  let items = memberCache.get(sig);
  if (!items) {
    const set = new Set(rules.a);
    if (group.preset && group.preset !== "custom" && group.preset !== "all") {
      for (const id of CATALOG) if (matchPreset(id, group.preset)) set.add(id);
    }
    for (const id of rules.r) set.delete(id);
    items = [...set];
    if (memberCache.size > 64) memberCache.clear();
    memberCache.set(sig, items);
  }
  // `removed` lets inGroup still match preset ids that are not in the catalogue
  return { name: group.name, preset: group.preset, items, removed: rules.r };
}

/** Old saves kept separate Gems and Ores groups; both presets now mean the
 *  single "ore" preset. Merge them into one Ore group at the first legacy
 *  position (and re-index their hand-edit rules) so nothing is collected twice. */
function migrateLegacyGroups(player, cfg) {
  const groups = Array.isArray(cfg.groups) ? cfg.groups : [];
  const isLegacy = (g) =>
    !!g && (g.preset === "gems" || g.preset === "ores" || g.name === "Gems" || g.name === "Ores");
  if (!groups.some(isLegacy)) return cfg;
  const oldRules = groups.map((_, i) => rulesOf(player, i));
  const newGroups = [];
  const newRules = [];
  let merged = null;
  let mergedRules = null;
  const items = [];
  const added = [];
  const removed = [];
  groups.forEach((g, i) => {
    if (!isLegacy(g)) {
      newGroups.push(g);
      newRules.push(oldRules[i]);
      return;
    }
    if (!merged) {
      merged = { ...g, name: "Ore", preset: "ore", items: [] };
      mergedRules = { a: [], r: [] };
      newGroups.push(merged);
      newRules.push(mergedRules);
    }
    if (Array.isArray(g.items)) items.push(...g.items);
    added.push(...(oldRules[i]?.a ?? []));
    removed.push(...(oldRules[i]?.r ?? []));
  });
  merged.items = [...new Set(items)];
  mergedRules.a = [...new Set(added)];
  mergedRules.r = [...new Set(removed)];
  // move the per-group rule properties to their new indices
  const clearCount = Math.max(groups.length, newGroups.length);
  for (let i = 0; i < clearCount; i++) saveRules(player, i, { a: [], r: [] });
  newRules.forEach((r, i) => {
    if (r.a.length || r.r.length) saveRules(player, i, r);
  });
  cfg.groups = newGroups;
  saveCfg(player, cfg);
  return cfg;
}

/** Config with every group resolved, for inGroup / rule matching. Collector
 *  is always on and auto-delete is always off: stored toggles are ignored so
 *  an old save can never turn pickups into deletions. */
function hydrateCfg(player, cfg) {
  cfg = migrateLegacyGroups(player, cfg);
  return {
    ...cfg,
    collector: true,
    deleteUnmatched: false,
    ignore: Array.isArray(cfg.ignore) ? cfg.ignore : [],
    max: cfg.max && typeof cfg.max === "object" ? cfg.max : {},
    groups: cfg.groups.map((g, i) => effectiveGroup(g, rulesOf(player, i))),
  };
}

function getCfg(player) {
  try {
    const raw = player.getDynamicProperty(CFG);
    if (typeof raw === "string") {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.groups)) {
        // Settings are always-on now: collector true, auto-delete false.
        // Older saves may still hold the old toggles; force the safe values
        // (ignore / max / groups stay backwards compatible).
        parsed.collector = true;
        parsed.deleteUnmatched = false;
        parsed.ignore = Array.isArray(parsed.ignore) ? parsed.ignore.filter((x) => typeof x === "string") : [];
        parsed.max = parsed.max && typeof parsed.max === "object" ? parsed.max : {};
        for (const g of parsed.groups) {
          if (g.preset === "mobdrops" || g.name === "Mob drops") {
            g.preset = "misc";
            g.name = "Misc";
          }
          // the "wood" preset is now called Trees; rename untouched default groups
          if (g.preset === "wood" && g.name === "Wood") g.name = "Trees";
        }
        for (const g of defaultConfig().groups) {
          // legacy gems / ores groups count as the merged Ore group (hydrateCfg
          // folds them together), so don't append a second Ore group
          const legacyOre = g.preset === "ore" && parsed.groups.some((x) => x.preset === "gems" || x.preset === "ores" || x.name === "Gems" || x.name === "Ores");
          if (!legacyOre && !parsed.groups.some((x) => x.name === g.name || x.preset === g.preset)) parsed.groups.push(g);
        }
        // older saves keep their extra rule ids in group.items; move them into
        // the delta store (preset + added - removed) and drop the field
        let migrated = false;
        parsed.groups.forEach((g, i) => {
          if (!Object.prototype.hasOwnProperty.call(g, "items")) return;
          const items = Array.isArray(g.items) ? g.items.filter((x) => typeof x === "string") : [];
          delete g.items;
          migrated = true;
          if (!items.length) return;
          const rules = rulesOf(player, i);
          const preset = g.preset && g.preset !== "custom" ? g.preset : "";
          const extra = preset ? items.filter((id) => !matchPreset(id, preset)) : items;
          rules.a = [...new Set([...rules.a, ...extra])];
          saveRules(player, i, rules);
        });
        if (migrated) saveCfg(player, parsed);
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
  { id: "count_desc", label: "Count high-low" },
  { id: "count_asc", label: "Count low-high" },
  { id: "name_asc", label: "Name A-Z" },
  { id: "name_desc", label: "Name Z-A" },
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

/** Ask for a search text. Returns undefined when the modal was cancelled. */
async function askSearch(player, title, placeholder, current) {
  const modal = new ModalFormData().title(title).textField("Item name", placeholder, current);
  const res = await modal.show(player);
  if (res.canceled) return undefined;
  return String((res.formValues ?? [])[0] ?? "")
    .trim()
    .slice(0, 40);
}

/** Ask for a search text and redraw the contents page with that filter. */
async function searchBox(player) {
  const q = await askSearch(player, "Search backpack", "e.g. log, diamond, sword", getQuery(player));
  if (q === undefined) return pageMenu(player);
  setQuery(player, q);
  setPage(player, 0);
  return pageMenu(player);
}

/** Case-insensitive substring match on the pretty name or the item id. */
function matchesQuery(key, query) {
  if (!query) return true;
  const lower = query.toLowerCase();
  const q = lower.replace(/\s+/g, "_");
  const label = labelOfKey(key).toLowerCase();
  const id = typeOfKey(key).toLowerCase();
  return label.includes(lower) || id.includes(q) || label.replace(/\s+/g, "_").includes(q);
}

const QUERIES = new Map();
function getQuery(player) {
  return QUERIES.get(player.id) ?? "";
}
function setQuery(player, q) {
  if (q) QUERIES.set(player.id, q);
  else QUERIES.delete(player.id);
}

/** Split sorted entries ([key, total]) into storage slots of at most
 *  SLOT_STACK items: full 64s first, the remainder last. Expanded AFTER
 *  sorting so every chunk of the same key stays adjacent. Each chunk is
 *  [key, chunkSize, total] where total is the whole stored amount of the key. */
function expandChunks(rows) {
  const out = [];
  for (const [key, n] of rows) {
    let left = n;
    while (left > 0) {
      const chunk = Math.min(left, SLOT_STACK);
      out.push([key, chunk, n]);
      left -= chunk;
    }
  }
  return out;
}

async function contentsChest(player) {
  const cfg = hydrateCfg(player, getCfg(player));
  const view = getView(player);
  const counts = getCounts(player);
  const sort = getSort(player);
  const q = getQuery(player);
  const rows = sortRows(
    Object.entries(counts).filter(([id, n]) => n > 0 && matchesView(id, cfg, view) && matchesQuery(id, q)),
    sort.id,
  );
  // one slot = at most 64 items (paging counts slots, not item types)
  const chunks = expandChunks(rows);
  const pages = Math.max(1, Math.ceil(chunks.length / CHEST_PAGE));
  const page = Math.min(getPage(player), pages - 1);
  setPage(player, page);
  const slice = chunks.slice(page * CHEST_PAGE, (page + 1) * CHEST_PAGE);

  const form = new ChestForm(
    CHEST_SLOTS,
    `Backpack - ${view === "all" ? "All items" : view}${q ? ` - "${q}"` : ""}${chunks.length ? "" : " (empty)"}`,
  );
  slice.forEach(([key, amount, total], i) => {
    const typeId = typeOfKey(key);
    form.slot(i, {
      name: labelOfKey(key),
      lore: [`\u00a7e${total} in the backpack`, `\u00a77Click to take ${amount} out`],
      texture: iconFor(typeId),
      stack: amount,
    });
  });
  // top tab row: one icon tab per view (all items + groups). Slot 69 holds the
  // cog ONLY while a group view is open (All items has no settings tab), so at
  // most 9 view tabs are drawn; extra custom groups are still reachable from
  // the rules list.
  const tabCount = SLOT_COG - SIDEBAR_START;
  const views = ["all", ...cfg.groups.map((g) => g.name)].slice(0, tabCount);
  const viewLabels = ["All items", ...cfg.groups.map((g) => g.name)].slice(0, tabCount);
  const viewIcons = ["minecraft:chest", ...cfg.groups.map((g) => TAB_ICONS[g.preset] || "minecraft:barrel")].slice(0, tabCount);
  views.forEach((v, i) => form.slot(SIDEBAR_START + i, {
    name: `${viewLabels[i]}${view === v ? " *" : ""}`,
    lore: ["\u00a77Click to switch view"],
    texture: iconFor(viewIcons[i]),
  }));
  const gi = cfg.groups.findIndex((g) => g.name === view);
  if (gi >= 0) {
    form.slot(SLOT_COG, {
      name: `Rules - ${view}`,
      lore: ["\u00a77Edit which items this group collects"],
      texture: "textures/ui/bp_cog.png",
    });
  }
  // control row: 5 text buttons drawn as real buttons by the 76 layout
  form.button(SLOT_PREV, page > 0 ? "<<" : " ");
  form.button(SLOT_SORT, "Sort");
  form.button(SLOT_SEARCH, q ? "Search*" : "Search");
  form.button(SLOT_PAGE, `${page + 1}/${pages}`);
  form.button(SLOT_NEXT, page < pages - 1 ? ">>" : " ");
  form.inventory(player, { icon: iconFor, name: (id) => labelOfKey(id) });

  const res = await form.show(player);
  if (res.canceled) return;
  const sel = res.selection;
  if (sel === SLOT_COG) {
    if (gi >= 0) {
      clearGroupQueries(player, gi);
      return rulesPage(player, gi, 0);
    }
    // no cog on All items: the empty slot just redraws
    return contentsChest(player);
  }
  if (sel >= SIDEBAR_START && sel < SLOT_COG) {
    const v = views[sel - SIDEBAR_START];
    if (!v) return contentsChest(player);
    setView(player, v);
    setQuery(player, "");
    setPage(player, 0);
    return contentsChest(player);
  }
  if (sel === SLOT_PREV && page > 0) {
    setPage(player, page - 1);
    return contentsChest(player);
  }
  if (sel === SLOT_NEXT && page < pages - 1) {
    setPage(player, page + 1);
    return contentsChest(player);
  }
  if (sel === SLOT_SORT) {
    const cur = SORTS.findIndex((s) => s.id === sort.id);
    player.setDynamicProperty(SORT, SORTS[(cur + 1) % SORTS.length].id);
    setPage(player, 0);
    return contentsChest(player);
  }
  if (sel === SLOT_SEARCH) return searchBox(player);
  if (sel >= 0 && sel < slice.length) {
    // take ONLY this slot's chunk (never the whole stored amount)
    withdraw(player, slice[sel][0], slice[sel][1]);
    return contentsChest(player);
  }
  if (sel >= CHEST_SLOTS) {
    // clicked one of the player's own inventory slots (buttons 76..111, drawn
    // clickable by the 76 layout): store that stack
    storeFromInventory(player, sel - CHEST_SLOTS);
    return contentsChest(player);
  }
  // empty slots / page label: redraw
  return contentsChest(player);
}

async function pageMenu(player) {
  try {
    return await contentsChest(player);
  } catch (err) {
    try {
      console.warn(`[backpack] chest form failed, using list: ${err}`);
    } catch {
      /* ignore */
    }
    return pageMenuList(player);
  }
}


async function pageMenuList(player) {
  const cfg = hydrateCfg(player, getCfg(player));
  const view = getView(player);
  const counts = getCounts(player);
  const sort = getSort(player);
  const q = getQuery(player);
  const rows = sortRows(
    Object.entries(counts).filter(([id, n]) => n > 0 && matchesView(id, cfg, view) && matchesQuery(id, q)),
    sort.id,
  );
  const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  let page = Math.min(getPage(player), pages - 1);
  setPage(player, page);
  const slice = rows.slice(page * PER_PAGE, (page + 1) * PER_PAGE);

  const body = `${summary(player, cfg)}\nPage ${page + 1}/${pages}`;
  const form = new ActionFormData()
    .title(`Backpack - ${view === "all" ? "All items" : view}`)
    .body(
      q
        ? `${body}\n\u00a77Search \u00a7f"${q}"\u00a77: ${rows.length} match${rows.length === 1 ? "" : "es"}`
        : rows.length === 0
          ? `${body}\n\u00a77No items yet - pick items up while wearing the backpack`
          : body,
    );
  form.button(`Sort: ${sort.label}`);
  form.button(q ? `Search: ${q}` : "Search");
  if (q) form.button("Clear search");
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
    return pageMenuList(player);
  }
  idx -= 1;
  if (idx === 0) return searchBox(player);
  idx -= 1;
  if (q) {
    if (idx === 0) {
      setQuery(player, "");
      setPage(player, 0);
      return pageMenuList(player);
    }
    idx -= 1;
  }
  if (idx < slice.length) {
    withdraw(player, slice[idx][0]);
    return pageMenuList(player);
  }
  idx -= slice.length;
  if (page > 0) {
    if (idx === 0) {
      setPage(player, page - 1);
      return pageMenuList(player);
    }
    idx--;
  }
  if (page < pages - 1) {
    if (idx === 0) {
      setPage(player, page + 1);
      return pageMenuList(player);
    }
    idx--;
  }
  return groupMenu(player);
}

/** Take items out of the store. `limit` caps the withdrawal to one slot's
 *  chunk; without it the whole stack size (maxAmount) is taken. */
function withdraw(player, key, limit) {
  try {
    const b = bucketOf(key);
    const shard = readShard(player, b);
    const have = shard[key] ?? 0;
    if (have <= 0) return;
    const { typeId } = parseKey(key);
    let max = 64;
    try {
      max = new ItemStack(typeId, 1).maxAmount || 64;
    } catch {
      /* ignore */
    }
    const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : Infinity;
    const take = Math.min(have, max, cap);
    if (take <= 0) return;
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
      shard[key] = have - moved;
      if (shard[key] <= 0) delete shard[key];
      writeShard(player, b, shard);
      player.sendMessage(`\u00a7aTook \u00a7f${labelOfKey(key)} x${moved}\u00a7a`);
    } else {
      player.sendMessage("\u00a7eInventory full");
    }
  } catch {
    /* ignore */
  }
}

/** Largest stack size of an item type (64 for almost everything). */
function maxStackOf(typeId) {
  try {
    return new ItemStack(typeId, 1).maxAmount || 64;
  } catch {
    return 64;
  }
}

/** Hand `amount` of a stored key to the player: inventory first, then drop
 *  whatever does not fit on the ground at their location. Returns the amount
 *  that could not be handed over (so the caller can keep it in the store). */
function giveOrDrop(player, key, amount) {
  let left = Math.max(0, Math.floor(Number(amount) || 0));
  if (!left) return 0;
  const { typeId } = parseKey(key);
  const max = maxStackOf(typeId);
  const inv = player.getComponent("minecraft:inventory")?.container;
  while (left > 0) {
    const take = Math.min(left, max);
    let rest = take;
    try {
      // Container.addItem returns undefined when everything fits
      rest = inv?.addItem(buildStack(key, take))?.amount ?? 0;
    } catch {
      rest = take;
    }
    left -= take - rest;
    if (rest > 0) {
      try {
        player.dimension.spawnItem(buildStack(key, rest), player.location);
      } catch {
        break; // could not drop it: caller keeps the rest in the store
      }
      left -= rest;
    }
  }
  return left;
}

/** A type is collected while some group accepts it and it is not ignored. */
function isCollected(cfg, typeId) {
  if (cfg.ignore?.includes(typeId)) return false;
  return !!groupOf(typeId, cfg);
}

/** Eject every stored stack whose item is no longer collected by any group
 *  (rule removed / preset replaced) so nothing is silently destroyed. Goes to
 *  the player's inventory and drops on the ground when the inventory is full. */
function ejectUncollected(player) {
  try {
    const cfg = hydrateCfg(player, getCfg(player));
    const counts = getCounts(player);
    let freed = 0;
    for (const [key, n] of Object.entries(counts)) {
      if (!(n > 0)) continue;
      const id = typeOfKey(key);
      if (isCollected(cfg, id)) continue;
      const failed = giveOrDrop(player, key, n);
      const moved = n - failed;
      if (moved <= 0) continue;
      const b = bucketOf(key);
      const shard = readShard(player, b);
      const now = (shard[key] ?? 0) - moved;
      if (now > 0) shard[key] = now;
      else delete shard[key];
      if (writeShard(player, b, shard)) freed += moved;
    }
    if (freed > 0) {
      try {
        player.sendMessage(
          `\u00a7eEjected \u00a7f${freed}\u00a7e item${freed === 1 ? "" : "s"} that are no longer collected to your inventory or the ground`,
        );
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
}

/** Move the stack in inventory slot `index` into the backpack (click on the
 *  inventory rows of the 76/66 layout; index = button - CHEST_SLOTS, where
 *  0..8 are the hotbar slots and 9..35 the main inventory). */
function storeFromInventory(player, index) {
  try {
    const inv = player.getComponent("minecraft:inventory")?.container;
    const stack = inv?.getItem(index);
    if (!stack) return;
    const cfg = getCfg(player);
    const key = keyOfStack(stack);
    const n = stack.amount;
    if (cfg.ignore?.includes(stack.typeId)) {
      player.sendMessage(`\u00a7e${prettyId(stack.typeId)} is ignored by the backpack`);
      return;
    }
    const reason = canStore(player, key, n);
    if (reason) {
      player.sendMessage(
        reason === "error"
          ? "\u00a7cCould not save the backpack"
          : "\u00a7cBackpack storage is full",
      );
      return;
    }
    inv.setItem(index, undefined);
    addStored(player, key, n);
    player.sendMessage(`\u00a7aStored \u00a7f${labelOfKey(key)} x${n}\u00a7a`);
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Rules screens: native chest-form grids (same 76 layout as the backpack)
//
// Rules grid: slots 0..59 = one icon per item the group collects, tabs 60..69
// = Back / Add / Search (63 is intentionally empty), controls 70..74 = prev, Search,
// Restore (N), page, next. Tapping an item removes it from the group; Add
// opens the catalogue picker (slots 0..59, 60 per page, Search + Clear, Back
// tab). A removed preset item records an exclusion (restorable) and stored
// stacks of an item no group collects any more are ejected to the player.
// ---------------------------------------------------------------------------

const TAB_BACK = 60;
const TAB_ADD = 61;
const TAB_SEARCH = 62;
const RULES_SLOT_SEARCH = 71;
const RULES_SLOT_RESTORE = 72;
const PICKER_SLOT_SEARCH = 71;
const PICKER_SLOT_CLEAR = 72;

function ruleCount(player, group, index) {
  if (group.preset === "all") return "everything";
  return `${effectiveGroup(group, rulesOf(player, index)).items.length} items`;
}

function prettySort(ids) {
  return [...ids].sort((a, b) => prettyId(a).localeCompare(prettyId(b)) || a.localeCompare(b));
}

const PRESET_CHOICES = [
  ["wood", "Trees"],
  ["ore", "Ore"],
  ["food", "Food"],
  ["misc", "Misc"],
  ["build", "Build / Redstone"],
  ["tools", "Tools"],
  ["blocks", "Blocks"],
  ["all", "All items"],
];

/** Show a list of { label, run } rows and dispatch the click. */
async function showRows(player, form, rows) {
  for (const r of rows) form.button(r.label);
  const res = await form.show(player);
  if (res.canceled) return undefined;
  return rows[res.selection]?.run?.();
}

// Search text for the rules grid and the catalogue picker, per player + group.
const RULE_QUERIES = new Map();
const PICK_QUERIES = new Map();
const queryKey = (player, gi) => `${player.id}|${gi}`;
function getRuleQuery(player, gi) {
  return RULE_QUERIES.get(queryKey(player, gi)) ?? "";
}
function setRuleQuery(player, gi, q) {
  if (q) RULE_QUERIES.set(queryKey(player, gi), q);
  else RULE_QUERIES.delete(queryKey(player, gi));
}
function getPickQuery(player, gi) {
  return PICK_QUERIES.get(queryKey(player, gi)) ?? "";
}
function setPickQuery(player, gi, q) {
  if (q) PICK_QUERIES.set(queryKey(player, gi), q);
  else PICK_QUERIES.delete(queryKey(player, gi));
}
function clearGroupQueries(player, gi) {
  setRuleQuery(player, gi, "");
  setPickQuery(player, gi, "");
}

async function rulesGroupsMenu(player) {
  const cfg = getCfg(player);
  const form = new ActionFormData()
    .title("Rules")
    .body(
      "Rules decide what the backpack collects.\n\nEach group is a list of 60 slots x 5 pages = 270 items. Tap a group to see and edit its list.\n\u00a77A preset group costs no storage; only your own add/remove edits are saved.",
    );
  const rows = cfg.groups.map((g, i) => ({
    label: `${g.name}  \u00a77(${ruleCount(player, g, i)})`,
    run: () => {
      clearGroupQueries(player, i);
      return rulesPage(player, i, 0);
    },
  }));
  rows.push({ label: "New group", run: () => newGroupModal(player) });
  rows.push({ label: "Back", run: () => contentsChest(player) });
  return showRows(player, form, rows);
}

async function newGroupModal(player) {
  const cfg = getCfg(player);
  const modal = new ModalFormData()
    .title("New group")
    .textField("Group name", "e.g. Building")
    .dropdown("Base rule", ["Custom (add items yourself)", "All items", "Trees", "Ore", "Food", "Misc", "Build / Redstone", "Tools", "Blocks"], 0);
  const res = await modal.show(player);
  if (!res.canceled) {
    const values = res.formValues ?? [];
    const name = String(values[0] ?? "").trim();
    const preset = ["custom", "all", "wood", "ore", "food", "misc", "build", "tools", "blocks"][Number(values[1]) ?? 0] ?? "custom";
    if (name && !cfg.groups.some((g) => g.name === name)) {
      cfg.groups.push({ name, preset });
      saveCfg(player, cfg);
      player.sendMessage(`\u00a7aGroup "${name}" added (${presetLabel(preset)})`);
    } else if (!name) {
      player.sendMessage("\u00a7eGroup name is required");
    } else {
      player.sendMessage(`\u00a7eA group named "${name}" already exists`);
    }
  }
  return rulesGroupsMenu(player);
}

async function rulesPage(player, gi, page) {
  return rulesGrid(player, gi, page);
}

async function rulesGrid(player, gi, pageArg) {
  const cfg = getCfg(player);
  const group = cfg.groups[gi];
  if (!group) return rulesGroupsMenu(player);
  if (group.preset === "all") return rulesAllPage(player, gi);
  const rules = rulesOf(player, gi);
  const q = getRuleQuery(player, gi);
  const members = prettySort(effectiveGroup(group, rules).items).filter((id) => matchesQuery(id, q));
  const capped = members.slice(0, MAX_RULES);
  const pages = Math.max(1, Math.ceil(capped.length / CHEST_PAGE));
  const page = Math.min(Math.max(0, Math.floor(Number(pageArg) || 0)), pages - 1);
  const slice = capped.slice(page * CHEST_PAGE, (page + 1) * CHEST_PAGE);
  const added = new Set(rules.a);

  const form = new ChestForm(
    CHEST_SLOTS,
    `Rules - ${group.name}${q ? ` - "${q}"` : ""} (${page + 1}/${pages}) - tap = remove`,
  );
  slice.forEach((id, i) => {
    form.slot(i, {
      name: `${prettyId(id)}${added.has(id) ? " (added)" : ""}`,
      lore: ["\u00a77Tap to remove. Use Add to pick items."],
      texture: iconFor(id),
    });
  });
  form.slot(TAB_BACK, { name: "Back", lore: ["\u00a77Back to backpack"], texture: ICON_BACK });
  form.slot(TAB_ADD, { name: "Add item", lore: ["\u00a77Pick items from the catalogue"], texture: iconFor("minecraft:emerald") });
  form.slot(TAB_SEARCH, { name: q ? "Search*" : "Search", lore: ["\u00a77Filter by name or id"], texture: ICON_SEARCH });
  form.button(SLOT_PREV, page > 0 ? "<<" : " ");
  form.button(RULES_SLOT_SEARCH, q ? "Search*" : "Search");
  form.button(RULES_SLOT_RESTORE, rules.r.length ? `Restore (${rules.r.length})` : " ");
  form.button(SLOT_PAGE, `${page + 1}/${pages}`);
  form.button(SLOT_NEXT, page < pages - 1 ? ">>" : " ");
  form.inventory(player, { icon: iconFor, name: (id) => labelOfKey(id) });

  const res = await form.show(player);
  if (res.canceled) return;
  const sel = res.selection;
  if (sel === TAB_BACK) {
    setRuleQuery(player, gi, "");
    setPickQuery(player, gi, "");
    return contentsChest(player);
  }
  if (sel === TAB_ADD) {
    setPickQuery(player, gi, "");
    return rulesPicker(player, gi, 0, page);
  }
  if (sel === TAB_SEARCH || sel === RULES_SLOT_SEARCH) {
    const next = await askSearch(player, `Search rules - ${group.name}`, "e.g. log, diamond", q);
    if (next !== undefined) setRuleQuery(player, gi, next);
    return rulesPage(player, gi, next === undefined ? page : 0);
  }
  if (sel === SLOT_PREV && page > 0) return rulesPage(player, gi, page - 1);
  if (sel === SLOT_NEXT && page < pages - 1) return rulesPage(player, gi, page + 1);
  if (sel === RULES_SLOT_RESTORE && rules.r.length) return restoreRemoved(player, gi, page);
  if (sel >= 0 && sel < slice.length) {
    removeMember(player, gi, slice[sel]);
    return rulesPage(player, gi, page);
  }
  if (sel >= CHEST_SLOTS) {
    storeFromInventory(player, sel - CHEST_SLOTS);
    return rulesPage(player, gi, page);
  }
  return rulesPage(player, gi, page);
}

async function rulesPicker(player, gi, pageArg, gridPage = 0) {
  const cfg = getCfg(player);
  const group = cfg.groups[gi];
  if (!group) return rulesGroupsMenu(player);
  const rules = rulesOf(player, gi);
  const q = getPickQuery(player, gi);
  const rows = prettySort(CATALOG.filter((id) => !isRuleMember(group, rules, id))).filter((id) =>
    matchesQuery(id, q),
  );
  const pages = Math.max(1, Math.ceil(rows.length / CHEST_PAGE));
  const page = Math.min(Math.max(0, Math.floor(Number(pageArg) || 0)), pages - 1);
  const slice = rows.slice(page * CHEST_PAGE, (page + 1) * CHEST_PAGE);
  const full = group.preset !== "all" && effectiveGroup(group, rules).items.length >= MAX_RULES;

  const form = new ChestForm(
    CHEST_SLOTS,
    `Add to ${group.name}${q ? ` - "${q}"` : ""} (${page + 1}/${pages}) - tap = add`,
  );
  slice.forEach((id, i) => {
    const blocked = full || id === IDS.backpack;
    form.slot(i, {
      name: prettyId(id),
      lore: [
        blocked
          ? full
            ? `\u00a7c${group.name} is full (${MAX_RULES} slots)`
            : "\u00a7cThe backpack itself cannot be a rule"
          : "\u00a77Tap to add to this group",
      ],
      texture: iconFor(id),
    });
  });
  form.slot(TAB_BACK, { name: "Back", lore: ["\u00a77Back to the rules grid"], texture: ICON_BACK });
  form.slot(TAB_SEARCH, { name: q ? "Search*" : "Search", lore: ["\u00a77Filter by name or id"], texture: ICON_SEARCH });
  form.button(SLOT_PREV, page > 0 ? "<<" : " ");
  form.button(PICKER_SLOT_SEARCH, q ? "Search*" : "Search");
  form.button(PICKER_SLOT_CLEAR, q ? "Clear" : " ");
  form.button(SLOT_PAGE, `${page + 1}/${pages}`);
  form.button(SLOT_NEXT, page < pages - 1 ? ">>" : " ");
  form.inventory(player, { icon: iconFor, name: (id) => labelOfKey(id) });

  const res = await form.show(player);
  if (res.canceled) return;
  const sel = res.selection;
  if (sel === TAB_BACK) {
    setPickQuery(player, gi, "");
    return rulesPage(player, gi, gridPage);
  }
  if (sel === TAB_SEARCH || sel === PICKER_SLOT_SEARCH) {
    const next = await askSearch(player, `Search items - add to ${group.name}`, "e.g. poppy, barrel", q);
    if (next !== undefined) setPickQuery(player, gi, next);
    return rulesPicker(player, gi, next === undefined ? page : 0, gridPage);
  }
  if (sel === PICKER_SLOT_CLEAR && q) {
    setPickQuery(player, gi, "");
    return rulesPicker(player, gi, 0, gridPage);
  }
  if (sel === SLOT_PREV && page > 0) return rulesPicker(player, gi, page - 1, gridPage);
  if (sel === SLOT_NEXT && page < pages - 1) return rulesPicker(player, gi, page + 1, gridPage);
  if (sel >= 0 && sel < slice.length) {
    const id = slice[sel];
    if (id === IDS.backpack) player.sendMessage("\u00a7eThe backpack itself cannot be a rule");
    else addMember(player, gi, id);
    return rulesPicker(player, gi, page, gridPage);
  }
  if (sel >= CHEST_SLOTS) {
    storeFromInventory(player, sel - CHEST_SLOTS);
    return rulesPicker(player, gi, page, gridPage);
  }
  return rulesPicker(player, gi, page, gridPage);
}

async function rulesAllPage(player, gi) {
  const cfg = getCfg(player);
  const group = cfg.groups[gi];
  if (!group) return rulesGroupsMenu(player);
  const form = new ActionFormData()
    .title(`Rules - ${group.name}`)
    .body("This group collects \u00a7fevery item\u00a7r, so it has no fixed list.\n\u00a77Pick a base rule to give it a list you can edit.");
  return showRows(player, form, [
    { label: "Change base rule", run: () => presetPicker(player, gi) },
    { label: "Back", run: () => contentsChest(player) },
  ]);
}

async function presetPicker(player, gi) {
  const cfg = getCfg(player);
  const group = cfg.groups[gi];
  if (!group) return rulesGroupsMenu(player);
  const form = new ActionFormData()
    .title(`Base rule - ${group.name}`)
    .body("Filling from a preset replaces this group's list with every catalogue item the preset matches. Your own add/remove edits are cleared.");
  const rows = PRESET_CHOICES.map(([preset, label]) => ({
    label,
    run: () => {
      const rules = rulesOf(player, gi);
      // only ask when the player would actually lose hand edits
      if (!rules.a.length && !rules.r.length) return applyPreset(player, gi, preset, label);
      return confirmPresetReplace(player, gi, preset, label, rules);
    },
  }));
  rows.push({ label: "Back", run: () => rulesPage(player, gi, 0) });
  return showRows(player, form, rows);
}

function applyPreset(player, gi, preset, label) {
  const cfg = getCfg(player);
  const group = cfg.groups[gi];
  const count = preset === "all" ? "everything" : `${CATALOG.filter((id) => matchPreset(id, preset)).length} items`;
  group.preset = preset;
  saveCfg(player, cfg);
  saveRules(player, gi, { a: [], r: [] });
  player.sendMessage(`\u00a7a${group.name} now collects \u00a7f${label}\u00a7a (${count})`);
  clearGroupQueries(player, gi);
  ejectUncollected(player);
  return rulesPage(player, gi, 0);
}

async function confirmPresetReplace(player, gi, preset, label, rules) {
  const cfg = getCfg(player);
  const group = cfg.groups[gi];
  const lost = [];
  if (rules.a.length) lost.push(`${rules.a.length} added item${rules.a.length === 1 ? "" : "s"}`);
  if (rules.r.length) lost.push(`${rules.r.length} removal${rules.r.length === 1 ? "" : "s"}`);
  const form = new ActionFormData()
    .title(`Replace ${group.name}'s list?`)
    .body(
      `Switching to \u00a7f${label}\u00a7r replaces the whole list.\n\u00a7cYour ${lost.join(" and ")} will be cleared.`,
    );
  return showRows(player, form, [
    { label: "Replace list", run: () => applyPreset(player, gi, preset, label) },
    { label: "Keep current list", run: () => rulesPage(player, gi, 0) },
  ]);
}

function restoreRemoved(player, gi, page) {
  try {
    const rules = rulesOf(player, gi);
    const n = rules.r.length;
    if (!n) return rulesPage(player, gi, page);
    rules.r = [];
    if (saveRules(player, gi, rules)) {
      player.sendMessage(`\u00a7aRestored \u00a7f${n}\u00a7a item${n === 1 ? "" : "s"} to \u00a7f${
        getCfg(player).groups[gi]?.name ?? "the group"
      }`);
    }
  } catch {
    /* ignore */
  }
  return rulesPage(player, gi, page);
}

function addMember(player, gi, id) {
  try {
    const cfg = getCfg(player);
    const group = cfg.groups[gi];
    if (!group) return false;
    if (id === IDS.backpack) {
      player.sendMessage("\u00a7eThe backpack itself cannot be a rule");
      return false;
    }
    const rules = rulesOf(player, gi);
    if (isRuleMember(group, rules, id)) {
      player.sendMessage(`\u00a7e${prettyId(id)} is already in \u00a7f${group.name}`);
      return false;
    }
    if (group.preset !== "all" && effectiveGroup(group, rules).items.length >= MAX_RULES) {
      player.sendMessage(`\u00a7e${group.name} is full (${MAX_RULES} slots)`);
      return false;
    }
    if (group.preset !== "custom" && matchPreset(id, group.preset)) {
      // was removed from the preset list: restoring it is cheaper than adding it
      rules.r = rules.r.filter((x) => x !== id);
    } else {
      rules.a = [...new Set([...rules.a, id])];
      rules.r = rules.r.filter((x) => x !== id);
    }
    if (saveRules(player, gi, rules)) {
      player.sendMessage(`\u00a7aAdded \u00a7f${prettyId(id)}\u00a7a to \u00a7f${group.name}`);
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

function removeMember(player, gi, id) {
  try {
    const cfg = getCfg(player);
    const group = cfg.groups[gi];
    if (!group) return false;
    if (!isRuleMember(group, rulesOf(player, gi), id)) return false;
    const rules = rulesOf(player, gi);
    if (rules.a.includes(id)) {
      rules.a = rules.a.filter((x) => x !== id);
    } else if (group.preset && group.preset !== "custom" && matchPreset(id, group.preset)) {
      if (!rules.r.includes(id)) rules.r = [...rules.r, id];
    } else {
      return false;
    }
    if (saveRules(player, gi, rules)) {
      player.sendMessage(`\u00a7bRemoved \u00a7f${prettyId(id)}\u00a7b from \u00a7f${group.name}`);
      // deleting a rule must never destroy stored stacks: anything no group
      // collects any more goes back to the player (inventory, then the ground)
      ejectUncollected(player);
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

/** Diagnostic: which pack id resolves vanilla item icons on this client. */
async function showUiTest(player) {
  const form = new CustomForm(player, "UI test - icons");
  form.label("Which buttons show an item icon? Each row uses a different imagePackId.");
  const packs = ["vanilla", "minecraft", "resource_pack", ICON_PACK, "AAA Utils RP"];
  const rows = [];
  for (let i = 0; i < packs.length; i += 3) rows.push(packs.slice(i, i + 3));
  for (const row of rows) {
    form.multiButtonRow(
      row.map((pack) => ({
        label: " ",
        onClick: () => {
          try {
            player.sendMessage(`\u00a7aUI test: \u00a7f${pack}\u00a7a works`);
          } catch {
            /* ignore */
          }
        },
        options: {
          tooltip: `pack: ${pack}`,
          imageDetails: { imagePackId: pack, imageSrc: "textures/items/diamond_sword" },
        },
      })),
    );
  }
  // our own RP path (custom textures need the .png suffix)
  form.button(" ", () => {}, {
    tooltip: "our RP (textures/ui/bp_unknown_item.png)",
    imageDetails: { imagePackId: ICON_PACK, imageSrc: FALLBACK_ICON },
  });
  form.closeButton();
  return form.show();
}

async function groupMenu(player) {
  const cfg = getCfg(player);
  const active = getView(player);
  const form = new CustomForm(player, "Backpack");
  form.label(`${summary(player, cfg)}\n\u00a7eActive group: \u00a7f${active === "all" ? "All items" : active}`);
  let choice = null;
  const card = (label, run) => ({
    label,
    onClick: () => {
      choice = run;
      try {
        form.close();
      } catch {
        /* ignore */
      }
    },
    options: { visible: true },
  });
  const views = ["all", ...cfg.groups.map((g) => g.name)];
  const labels = ["All items", ...cfg.groups.map((g) => g.name)];
  const cards = views.map((view, i) =>
    card(`${labels[i]}${active === view ? " *" : ""}`, () => {
      setView(player, view);
      setQuery(player, "");
      setPage(player, 0);
      return pageMenu(player);
    }),
  );
  cards.push(
    card("Rules", () => rulesGroupsMenu(player)),
    card("Close", () => {}),
  );
  for (let i = 0; i < cards.length; i += 3) form.multiButtonRow(cards.slice(i, i + 3));
  try {
    await form.show(player);
  } catch {
    /* ignore */
  }
  if (choice) return choice();
}

function openBackpackMenu(player) {
  system.run(() => {
    pageMenu(player).catch((err) => {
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
    const typeId = stack.typeId;
    // rules (group / ignore / cap) are per item type, storage keys per variant.
    // Totals are only needed when a cap applies to this type, which keeps the
    // common pickup down to one rule read plus one shard read/write.
    let decision;
    if (cfg.max && Number.isFinite(cfg.max[typeId])) {
      const counts = getCounts(player);
      const totals = {};
      for (const [k, n] of Object.entries(counts)) {
        const t = typeOfKey(k);
        totals[t] = (totals[t] ?? 0) + n;
      }
      decision = applyPickup({ items: totals }, hydrateCfg(player, cfg), typeId, stack.amount);
    } else {
      decision = applyPickup({ items: {} }, hydrateCfg(player, cfg), typeId, stack.amount);
    }
    if (decision.pass > 0) return;

    const itemEntityId = event.item.id;
    const key = keyOfStack(stack);
    const store = decision.store;
    const destroy = decision.destroy;
    // over the cap: pass the whole pickup to the player's inventory instead of
    // destroying it (auto-delete is always off, nothing is ever destroyed)
    if (destroy > 0 && groupOf(typeId, hydrateCfg(player, cfg))) {
      try {
        player.sendMessage(
          `\u00a7eBackpack cap reached for \u00a7f${prettyId(typeId)}\u00a7e (cap \u00a7f${cfg.max?.[typeId] ?? 0}\u00a7e) - left in your inventory`,
        );
      } catch {
        /* ignore */
      }
      return;
    }
    // refuse to start a store that would not fit in the shard / player budget
    if (store > 0) {
      const reason = canStore(player, key, store);
      if (reason) {
        try {
          player.sendMessage(
            reason === "error"
              ? "\u00a7cCould not save the backpack - item left in your inventory"
              : "\u00a7cBackpack storage is full - item left in your inventory",
          );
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
          addStored(player, key, store);
          // cancelled pickup skips the vanilla pop sound, so play it ourselves
          try {
            player.playSound("random.pop", { volume: 0.3, pitch: 1.1 + Math.random() * 0.3 });
          } catch {
            /* ignore */
          }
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
  // The BEFORE event is what actually fires on every client: console clients
  // do not raise the after event when vanilla would ignore the tap.
  world.beforeEvents.playerInteractWithBlock?.subscribe((event) => {
    try {
      const player = event.player;
      if (!player || !player.isSneaking) return;
      if (!isWearingBackpack(player)) return;
      if (event.itemStack) return;
      event.cancel = true;
      openBackpackMenu(player);
    } catch {
      /* ignore */
    }
  });

  // Sneak + interact on a block - after event path (PC clients that do fire it).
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

  // Sneak + interact with an entity (same gesture, aimed at a mob or player).
  world.beforeEvents.playerInteractWithEntity?.subscribe((event) => {
    try {
      const player = event.player;
      if (!player || !player.isSneaking) return;
      if (!isWearingBackpack(player)) return;
      if (event.itemStack) return;
      event.cancel = true;
      openBackpackMenu(player);
    } catch {
      /* ignore */
    }
  });

  world.afterEvents.playerInteractWithEntity.
    subscribe?.((event) => {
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

  // Console friendly trigger: crouch + Jump (crouch + A on an Xbox) opens the
  // backpack menu.
  world.afterEvents.playerButtonInput?.subscribe((event) => {
    try {
      const player = event.player;
      if (!player) return;
      if (String(event.newButtonState) !== "Pressed") return;
      if (String(event.button) !== "Jump") return;
      if (!player.isSneaking) return;
      if (!isWearingBackpack(player)) return;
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
              `[backpack] info ${p.name}: worn=${isWearingBackpack(p)} view=${getView(p)} page=${getPage(p)} types=${stacks.length} total=${stacks.reduce((s, [, n]) => s + n, 0)} bytes=${storageBytes(p)} collector=${cfg.collector} deleteUnmatched=${cfg.deleteUnmatched} groups=${cfg.groups.length} rules=${cfg.groups
                .map((g, i) => `${g.name}:${ruleCount(p, g, i)}`)
                .join("/")} top=${stacks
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
      if (event.id === "utils:backpack") {
        const p = event.initiator?.typeId === "minecraft:player" ? event.initiator : world.getAllPlayers()[0];
        if (p && isWearingBackpack(p)) openBackpackMenu(p);
        return;
      }
      // Legacy form view (fallback / diagnostics): /scriptevent utils:bpform <view>
      if (event.id === "utils:bpform") {
        const p = event.initiator?.typeId === "minecraft:player" ? event.initiator : world.getAllPlayers()[0];
        if (!p || !isWearingBackpack(p)) return;
        const view = String(event.message ?? "").trim() || "all";
        setView(p, view);
        setPage(p, 0);
        system.run(() => {
          pageMenu(p).catch(() => {});
        });
        return;
      }
      if (event.id === "utils:uitest") {
        const p = event.initiator?.typeId === "minecraft:player" ? event.initiator : world.getAllPlayers()[0];
        if (p) system.run(() => showUiTest(p).catch(() => {}));
      }
      return;
    } catch {
      /* ignore */
    }
  });
}
