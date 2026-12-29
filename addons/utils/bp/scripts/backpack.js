import { EnchantmentTypes, EquipmentSlot, ItemStack, system, world } from "@minecraft/server";
import {
  ActionFormData,
  CustomForm,
  ModalFormData,
  ObservableBoolean,
  ObservableString,
} from "@minecraft/server-ui";
import { IDS } from "./config.js";
import { CATALOG } from "./catalog.js";
import { iconFor, FALLBACK as FALLBACK_ICON } from "./icons.js";
import { applyPickup, defaultConfig, groupOf, inGroup, matchPreset, presetLabel, prettyId } from "./boxdata.js";

// ---------------------------------------------------------------------------
// Aether Backpack
//
// Wearable chest item that doubles as the Aether jetpack (flight.js checks the
// same chest slot) and as a lamp (lantern.js gives night vision while worn).
//
// Two separate screens:
//   Backpack  - what it holds (view + withdraw), 27 per page
//   Rules     - what it collects: one list per group, 27 slots x 10 pages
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

const PER_PAGE = 27;
const MAX_PAGES = 10;
const MAX_RULES = PER_PAGE * MAX_PAGES;
const GRID_COLS = 3;

// Native view: the backpack is set down as a real container entity
// (utils:bpstore, 54 slots) so the player gets the vanilla chest screen -
// real item icons, drag, stack - instead of a script form. The stable script
// API cannot open a container for a player, so the player taps the entity.
// Whatever is left in the container folds back into the virtual storage when
// the screen closes, so nothing can be lost or duplicated.
const CHEST_ENTITY = "utils:bpstore";
const CHEST_PROP = "ut_bp_chest"; // entity id currently set down by this player
const CHEST_OWNER = "bp_owner"; // dynamic property on the container entity
const CHEST_SLOTS = 54;
// resource pack that owns the fallback icon (textures/ui/bp_unknown_item.png)
const ICON_PACK = "3f678caa-a8ac-406d-a665-ff99fa6aa528";
/** Transparent tile: text-only buttons keep an image slot so rows line up. */
const BLANK_ICON = "textures/ui/bp_blank.png";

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

/** Config with every group resolved, for inGroup / rule matching. */
function hydrateCfg(player, cfg) {
  return {
    ...cfg,
    groups: cfg.groups.map((g, i) => effectiveGroup(g, rulesOf(player, i))),
  };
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

// ---------------------------------------------------------------------------
// Slot grid (data-driven CustomForm)
//
// 3 x 9 icon slots, one button per slot: icon only, item name + count on the
// hover tooltip. Everything is bound to observables, so picking a slot
// updates the screen in place instead of closing and reopening forms.
// ---------------------------------------------------------------------------

class SlotGrid {
  constructor(player, title, topTitle, topSub) {
    this.player = player;
    this.formTitle = typeof title === "string" ? new ObservableString(title) : title;
    this.form = new CustomForm(player, this.formTitle);
    this.title = new ObservableString(topTitle ?? "");
    this.sub = new ObservableString(topSub ?? "");
    this.form.label(this.title);
    this.form.label(this.sub);
    this.topCells = [];
    for (let i = 0; i < GRID_COLS; i++) this.topCells.push(this.makeCell());
    this.form.multiButtonRow(this.topCells.map((c) => c.button));
    this.cells = [];
    for (let r = 0; r < PER_PAGE / GRID_COLS; r++) {
      const row = [];
      for (let c = 0; c < GRID_COLS; c++) row.push(this.makeCell());
      this.cells.push(row);
      this.form.multiButtonRow(row.map((cell) => cell.button));
    }
    this.navCells = [];
    for (let i = 0; i < GRID_COLS; i++) this.navCells.push(this.makeCell());
    this.form.multiButtonRow(this.navCells.map((c) => c.button));
    this.footCells = [];
    for (let i = 0; i < 2; i++) this.footCells.push(this.makeCell());
    this.form.multiButtonRow(this.footCells.map((c) => c.button));
    this.form.closeButton();
  }

  makeCell() {
    const cell = {
      label: new ObservableString(" "),
      tooltip: new ObservableString(""),
      visible: new ObservableBoolean(false),
      src: new ObservableString(BLANK_ICON),
      onClick: () => {},
    };
    cell.button = {
      label: cell.label,
      onClick: () => {
        try {
          cell.onClick();
        } catch (err) {
          try {
            console.warn(`[backpack] slot click failed: ${err}`);
          } catch {
            /* ignore */
          }
        }
      },
      options: {
        visible: cell.visible,
        tooltip: cell.tooltip,
        imageDetails: { imagePackId: ICON_PACK, imageSrc: cell.src },
      },
    };
    return cell;
  }

  /** items: [{ tooltip, src, onClick }] - extra slots are hidden. */
  setSlots(slots) {
    let i = 0;
    for (const row of this.cells) {
      for (const cell of row) {
        const s = slots[i++];
        if (!s) {
          cell.visible.setData(false);
          cell.onClick = () => {};
          continue;
        }
        cell.visible.setData(true);
        cell.label.setData(" ");
        cell.tooltip.setData(s.tooltip);
        cell.src.setData(s.src ?? FALLBACK_ICON);
        cell.onClick = s.onClick;
      }
    }
  }

  /** cells: [{ label, tooltip, visible, onClick }] (3 per row) */
  setRow(cells, rowCells) {
    cells.forEach((cell, i) => {
      const c = rowCells[i];
      if (!c || c.visible === false) {
        cell.visible.setData(false);
        cell.onClick = () => {};
        return;
      }
      cell.visible.setData(true);
      cell.label.setData(c.label ?? "");
      cell.tooltip.setData(c.tooltip ?? "");
      cell.src.setData(c.src ?? BLANK_ICON);
      cell.onClick = c.onClick ?? (() => {});
    });
  }

  /** Close this screen and open another one on the next tick. */
  then(fn) {
    try {
      this.form.close();
    } catch {
      /* ignore */
    }
    system.run(() => {
      try {
        fn();
      } catch (err) {
        try {
          console.warn(`[backpack] navigation failed: ${err}`);
        } catch {
          /* ignore */
        }
      }
    });
  }

  show() {
    return this.form.show();
  }
}

/** Ask for a search text and redraw the contents page with that filter. */
async function searchBox(player) {
  const modal = new ModalFormData()
    .title("Search backpack")
    .textField("Item name", "e.g. log, diamond, sword", getQuery(player));
  const res = await modal.show(player);
  if (res.canceled) return contentsGrid(player);
  const q = String((res.formValues ?? [])[0] ?? "")
    .trim()
    .slice(0, 40);
  setQuery(player, q);
  setPage(player, 0);
  return contentsGrid(player);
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

async function contentsGrid(player) {
  const cfg0 = getCfg(player);
  const view0 = getView(player);
  const grid = new SlotGrid(player, `Backpack - ${view0 === "all" ? "All items" : view0}`);
  const draw = () => {
    const cfg = hydrateCfg(player, getCfg(player));
    const view = getView(player);
    const counts = getCounts(player);
    const sort = getSort(player);
    const q = getQuery(player);
    const rows = sortRows(
      Object.entries(counts).filter(
        ([id, n]) => n > 0 && matchesView(id, cfg, view) && matchesQuery(id, q),
      ),
      sort.id,
    );
    const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
    const page = Math.min(getPage(player), pages - 1);
    setPage(player, page);
    const slice = rows.slice(page * PER_PAGE, (page + 1) * PER_PAGE);
    grid.title.setData(`${summary(player, cfg)}\nPage ${page + 1}/${pages}`);
    grid.sub.setData(
      q
        ? `\u00a77Search \u00a7f"${q}"\u00a77: ${rows.length} match${rows.length === 1 ? "" : "es"}`
        : rows.length === 0
          ? "No items yet - pick items up while wearing the backpack"
          : "\u00a77Tap a slot to take it out  |  \u00a7fSort: " + sort.label,
    );
    grid.setRow(grid.topCells, [
      {
        label: q ? `Search: ${q.length > 12 ? `${q.slice(0, 12)}..` : q}` : "Search",
        tooltip: "Search this view by item name",
        onClick: () => grid.then(() => searchBox(player)),
      },
      {
        label: "Clear search",
        tooltip: "Show everything in this view again",
        visible: !!q,
        onClick: () => {
          setQuery(player, "");
          setPage(player, 0);
          draw();
        },
      },
      { label: "", visible: false },
    ]);
    grid.setSlots(
      slice.map(([key, n]) => ({
        tooltip: `${labelOfKey(key)} x${n}`,
        src: iconFor(typeOfKey(key)),
        onClick: () => {
          withdraw(player, key);
          draw();
        },
      })),
    );
    grid.setRow(grid.navCells, [
      {
        label: page > 0 ? "<< Prev" : "",
        visible: page > 0,
        onClick: () => {
          setPage(player, page - 1);
          draw();
        },
      },
      {
        label: `Sort: ${sort.label}`,
        onClick: () => {
          const cur = SORTS.findIndex((s) => s.id === sort.id);
          player.setDynamicProperty(SORT, SORTS[(cur + 1) % SORTS.length].id);
          setPage(player, 0);
          draw();
        },
      },
      {
        label: page < pages - 1 ? "Next >>" : "",
        visible: page < pages - 1,
        onClick: () => {
          setPage(player, page + 1);
          draw();
        },
      },
    ]);
    grid.setRow(grid.footCells, [
      {
        label: "Back to groups",
        onClick: () => {
          setQuery(player, "");
          grid.then(() => groupMenu(player));
        },
      },
    ]);
  };
  draw();
  return grid.show();
}

async function pageMenu(player) {
  try {
    return await contentsGrid(player);
  } catch (err) {
    try {
      console.warn(`[backpack] grid contents failed, using list: ${err}`);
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

function withdraw(player, key) {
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

// ---------------------------------------------------------------------------
// Native chest view
// ---------------------------------------------------------------------------

function stackSizeOf(key) {
  try {
    const { typeId } = parseKey(key);
    return new ItemStack(typeId, 1).maxAmount || 64;
  } catch {
    return 64;
  }
}

/** Take n of key out of storage (returns how many were actually removed). */
function removeStored(player, key, n) {
  const b = bucketOf(key);
  const shard = readShard(player, b);
  const have = shard[key] ?? 0;
  const take = Math.min(have, n);
  if (take <= 0) return 0;
  if (have - take <= 0) delete shard[key];
  else shard[key] = have - take;
  writeShard(player, b, shard);
  return take;
}

function chestEntityOf(player) {
  try {
    const id = player.getDynamicProperty(CHEST_PROP);
    if (typeof id !== "string" || !id) return undefined;
    const ent = world.getEntity(id);
    if (ent && ent.isValid !== false && ent.typeId === CHEST_ENTITY) return ent;
  } catch {
    /* stale id */
  }
  return undefined;
}

/** Read what the player left in the container and fold it back into storage. */
function absorbChest(ent, quiet) {
  try {
    if (!ent || ent.isValid === false || ent.typeId !== CHEST_ENTITY) return;
    const ownerId = String(ent.getDynamicProperty(CHEST_OWNER) ?? "");
    const player = (ownerId && world.getEntity(ownerId)) || undefined;
    if (!player) return; // owner offline: keep the entity so the items survive
    const container = ent.getComponent("minecraft:inventory")?.container;
    let types = 0;
    let total = 0;
    if (container) {
      for (let i = 0; i < container.size; i++) {
        const item = container.getItem(i);
        if (!item || !item.amount) continue;
        container.setItem(i, undefined);
        const key = keyOfStack(item);
        const failed = addStored(player, key, item.amount);
        if (!failed) {
          types++;
          total += item.amount;
        } else {
          // storage full: hand the stack back instead of deleting it
          let left = item;
          try {
            left = player.getComponent("minecraft:inventory")?.container?.addItem(item) ?? item;
          } catch {
            /* keep it */
          }
          if (left && left.amount > 0) {
            try {
              player.dimension.spawnItem(left, player.location);
            } catch {
              /* ignore */
            }
          }
          try {
            player.sendMessage("\u00a7eBackpack storage full - item returned to you");
          } catch {
            /* ignore */
          }
        }
      }
    }
    ent.remove();
    try {
      player.setDynamicProperty(CHEST_PROP, undefined);
    } catch {
      /* ignore */
    }
    if (!quiet) {
      try {
        player.sendMessage(`\u00a77Backpack packed up: \u00a7f${types}\u00a77 types, \u00a7f${total}\u00a77 items`);
      } catch {
        /* ignore */
      }
    }
  } catch (err) {
    try {
      console.warn(`[backpack] chest absorb failed: ${err}`);
    } catch {
      /* ignore */
    }
  }
}

/** Absorb any set-down backpack entity that belongs to this player. */
function sweepChests(player) {
  try {
    for (const dimId of ["minecraft:overworld", "minecraft:nether", "minecraft:the_end"]) {
      const dim = world.getDimension(dimId);
      for (const ent of dim.getEntities({ type: CHEST_ENTITY }) ?? []) {
        if (String(ent.getDynamicProperty(CHEST_OWNER) ?? "") === player.id) absorbChest(ent, true);
      }
    }
  } catch {
    /* ignore */
  }
}

/**
 * Set the backpack down in front of the player as a real 54-slot container
 * entity filled with the current view's items. Returns false when there is
 * nothing to show (or spawning failed and the caller should fall back).
 */
function setDownBackpack(player, quiet) {
  let ent;
  try {
    const prev = chestEntityOf(player);
    if (prev) absorbChest(prev, true);
    const cfg = hydrateCfg(player, getCfg(player));
    const view = getView(player);
    // the native chest has no search box: always show the whole active view
    setQuery(player, "");
    const rows = sortRows(
      Object.entries(getCounts(player)).filter(([k, n]) => n > 0 && matchesView(k, cfg, view)),
      getSort(player).id,
    );
    if (!rows.length) {
      if (!quiet) {
        try {
          player.sendMessage("\u00a7eBackpack is empty - pick items up while wearing it");
        } catch {
          /* ignore */
        }
      }
      return false;
    }
    // build the stacks first so a failure cannot half-remove the storage
    const stacks = [];
    let overflow = 0;
    for (const [key, n] of rows) {
      let left = n;
      const size = stackSizeOf(key);
      while (left > 0) {
        const take = Math.min(left, size);
        if (stacks.length >= CHEST_SLOTS) {
          overflow += take;
        } else {
          stacks.push({ key, take, stack: buildStack(key, take) });
        }
        left -= take;
      }
    }
    const rot = player.getRotation?.() ?? { x: 0, y: 0 };
    const yaw = (Number(rot.y) || 0) * (Math.PI / 180);
    const loc = {
      x: player.location.x - Math.sin(yaw) * 1.1,
      y: player.location.y + 0.1,
      z: player.location.z + Math.cos(yaw) * 1.1,
    };
    const dim = player.dimension ?? world.getDimension("minecraft:overworld");
    ent = dim.spawnEntity(CHEST_ENTITY, loc);
    const container = ent.getComponent("minecraft:inventory")?.container;
    if (!container) throw new Error("bpstore has no container");
    let placed = 0;
    let total = 0;
    for (const row of stacks) {
      container.setItem(placed, row.stack);
      removeStored(player, row.key, row.take);
      placed++;
      total += row.take;
    }
    ent.setDynamicProperty(CHEST_OWNER, player.id);
    player.setDynamicProperty(CHEST_PROP, ent.id);
    if (!quiet) {
      const extra = overflow > 0 ? ` (showing ${placed} stacks, ${overflow} more stay in storage)` : "";
      try {
        player.sendMessage(`\u00a7aBackpack set down - \u00a7ftap it\u00a7r\u00a7a to open\u00a7r (${total} items)${extra}`);
      } catch {
        /* ignore */
      }
    }
    return true;
  } catch (err) {
    try {
      console.warn(`[backpack] set down failed: ${err}`);
    } catch {
      /* ignore */
    }
    if (ent) {
      try {
        absorbChest(ent, true);
      } catch {
        /* ignore */
      }
    }
    return false;
  }
}

function openBackpackChest(player) {
  system.run(() => {
    if (!setDownBackpack(player, false)) {
      // no entity (or nothing stored): fall back to the script form view
      openBackpackMenu(player);
    }
  });
}

async function groupsMenu(player) {
  const cfg = getCfg(player);
  const form = new ActionFormData()
    .title("Backpack - Groups")
    .body(
      `Groups decide what the backpack collects.\n\n${cfg.groups
        .map((g, i) => `- ${g.name} (${presetLabel(g.preset)}) ${ruleCount(player, g, i)}`)
        .join("\n")}`,
    )
    .button("New group")
    .button("Edit rules")
    .button("Back");
  const res = await form.show(player);
  if (res.canceled || res.selection === 2) return settingsMenu(player);
  if (res.selection === 1) return rulesGroupsMenu(player);
  const modal = new ModalFormData()
    .title("New group")
    .textField("Group name", "e.g. Building")
    .dropdown("Base rule", ["Custom (add items yourself)", "All items", "Wood", "Gems", "Ores", "Food", "Misc", "Build / Redstone", "Tools", "Blocks"], 0);
  const res2 = await modal.show(player);
  if (!res2.canceled) {
    const values = res2.formValues ?? [];
    const name = String(values[0] ?? "").trim();
    const preset = ["custom", "all", "wood", "gems", "ores", "food", "misc", "build", "tools", "blocks"][Number(values[1]) ?? 0] ?? "custom";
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
  return settingsMenu(player);
}

// ---------------------------------------------------------------------------
// Rules screen: what a group collects, 27 slots per page, 10 pages max
// (270 items). A row can be tapped to remove it; "+ Add item" adds from the
// hand, from a preset, or by browsing the catalogue.
// ---------------------------------------------------------------------------

function ruleCount(player, group, index) {
  if (group.preset === "all") return "everything";
  return `${effectiveGroup(group, rulesOf(player, index)).items.length} items`;
}

function prettySort(ids) {
  return [...ids].sort((a, b) => prettyId(a).localeCompare(prettyId(b)) || a.localeCompare(b));
}

const PRESET_CHOICES = [
  ["wood", "Wood"],
  ["gems", "Gems"],
  ["ores", "Ores"],
  ["food", "Food"],
  ["misc", "Misc"],
  ["build", "Build / Redstone"],
  ["tools", "Tools"],
  ["blocks", "Blocks"],
  ["all", "All items"],
];

function letterOf(id) {
  const c = prettyId(id).charAt(0).toUpperCase();
  return c >= "A" && c <= "Z" ? c : "#";
}

/** Show a list of { label, run } rows and dispatch the click. */
async function showRows(player, form, rows) {
  for (const r of rows) form.button(r.label);
  const res = await form.show(player);
  if (res.canceled) return undefined;
  return rows[res.selection]?.run?.();
}

async function rulesGroupsMenu(player) {
  const cfg = getCfg(player);
  const form = new ActionFormData()
    .title("Rules")
    .body(
      "Rules decide what the backpack and the Storage Box collect.\n\nEach group is a list of 27 slots x 10 pages = 270 items. Tap a group to see and edit its list.\n\u00a77A preset group costs no storage; only your own add/remove edits are saved.",
    );
  const rows = cfg.groups.map((g, i) => ({
    label: `${g.name}  \u00a77(${ruleCount(player, g, i)})`,
    run: () => rulesPage(player, i, 0),
  }));
  rows.push({ label: "Back", run: () => groupMenu(player) });
  return showRows(player, form, rows);
}

async function rulesPage(player, gi, page) {
  try {
    return await rulesGrid(player, gi, page);
  } catch (err) {
    try {
      console.warn(`[backpack] grid rules failed, using list: ${err}`);
    } catch {
      /* ignore */
    }
    return rulesPageList(player, gi, page);
  }
}

async function rulesGrid(player, gi, pageArg) {
  const cfg = getCfg(player);
  const group = cfg.groups[gi];
  if (!group) return rulesGroupsMenu(player);
  if (group.preset === "all") return rulesAllPage(player, gi);
  const grid = new SlotGrid(player, new ObservableString(`Rules - ${group.name}`));
  let page = pageArg;
  const draw = () => {
    const g = getCfg(player).groups[gi] ?? group;
    const rules = rulesOf(player, gi);
    const members = prettySort(effectiveGroup(g, rules).items);
    const pages = Math.min(MAX_PAGES, Math.max(1, Math.ceil(members.length / PER_PAGE)));
    page = Math.min(Math.max(0, page), pages - 1);
    const slice = members.slice(page * PER_PAGE, (page + 1) * PER_PAGE);
    const added = new Set(rules.a);
    grid.formTitle.setData(`Rules - ${g.name} (${page + 1}/${pages})`);
    grid.title.setData(`${members.length} / ${MAX_RULES} slots used  |  page ${page + 1}/${pages}`);
    grid.sub.setData(`\u00a77Base rule: ${presetLabel(g.preset)}  |  tap a slot to remove it`);
    grid.setSlots(
      slice.map((id) => ({
        tooltip: `${prettyId(id)}${added.has(id) ? " (added)" : ""} - tap to remove`,
        src: iconFor(id),
        onClick: () => {
          removeMember(player, gi, id);
          draw();
        },
      })),
    );
    grid.setRow(grid.topCells, [
      { label: "+ Add item", onClick: () => grid.then(() => addRuleMenu(player, gi)) },
      {
        label: rules.r.length ? `Restore removed (${rules.r.length})` : "",
        visible: rules.r.length > 0,
        onClick: () => {
          restoreRemoved(player, gi, page);
          draw();
        },
      },
      {
        label: "Change preset",
        tooltip: "Replace the list with a preset",
        onClick: () => grid.then(() => presetPicker(player, gi)),
      },
    ]);
    grid.setRow(grid.navCells, [
      {
        label: page > 0 ? "<< Prev" : "",
        visible: page > 0,
        onClick: () => {
          page -= 1;
          draw();
        },
      },
      {
        label: `Page ${page + 1}/${pages}`,
        visible: pages > 1,
        onClick: () => grid.then(() => rulesPagePicker(player, gi, page, pages)),
      },
      {
        label: page < pages - 1 ? "Next >>" : "",
        visible: page < pages - 1,
        onClick: () => {
          page += 1;
          draw();
        },
      },
    ]);
    grid.setRow(grid.footCells, [{ label: "Back to rules", onClick: () => grid.then(() => rulesGroupsMenu(player)) }]);
  };
  draw();
  return grid.show();
}

async function rulesPagePicker(player, gi, page, pages) {
  const cfg = getCfg(player);
  const group = cfg.groups[gi];
  const rules = rulesOf(player, gi);
  const members = effectiveGroup(group, rules).items;
  const form = new ActionFormData().title(`Rules - ${group.name} pages`);
  const picks = [];
  for (let i = 0; i < pages; i++) {
    const from = i * PER_PAGE + 1;
    const to = Math.min(members.length, (i + 1) * PER_PAGE);
    picks.push({ label: `Page ${i + 1}  \u00a77(slots ${from}-${to})`, run: () => rulesPage(player, gi, i) });
  }
  picks.push({ label: "Back", run: () => rulesPage(player, gi, page) });
  return showRows(player, form, picks);
}

async function rulesPageList(player, gi, page) {
  const cfg = getCfg(player);
  const group = cfg.groups[gi];
  if (!group) return rulesGroupsMenu(player);
  if (group.preset === "all") return rulesAllPage(player, gi);
  const rules = rulesOf(player, gi);
  const members = prettySort(effectiveGroup(group, rules).items);
  const pages = Math.min(MAX_PAGES, Math.max(1, Math.ceil(members.length / PER_PAGE)));
  const p = Math.min(Math.max(0, page), pages - 1);
  const slice = members.slice(p * PER_PAGE, (p + 1) * PER_PAGE);
  const added = new Set(rules.a);
  const body =
    `${members.length} / ${MAX_RULES} slots used  |  page ${p + 1}/${pages}` +
    `\n\u00a77Base rule: ${presetLabel(group.preset)}` +
    `\n\u00a77Tap a slot to remove it from this group.`;
  const form = new ActionFormData().title(`Rules - ${group.name} (${p + 1}/${pages})`).body(body);
  const rows = [{ label: "+ Add item", run: () => addRuleMenu(player, gi) }];
  for (const id of slice) {
    rows.push({
      label: prettyId(id) + (added.has(id) ? "  \u00a77(added)" : ""),
      run: () => {
        removeMember(player, gi, id);
        return rulesPageList(player, gi, p);
      },
    });
  }
  if (rules.r.length) {
    rows.push({
      label: `Restore removed (${rules.r.length})`,
      run: () => restoreRemoved(player, gi, p),
    });
  }
  if (p > 0) rows.push({ label: "<< Previous page", run: () => rulesPageList(player, gi, p - 1) });
  if (pages > 1) {
    rows.push({
      label: `Jump to page...`,
      run: () => {
        const jump = new ActionFormData().title(`Rules - ${group.name} pages`);
        const picks = [];
        for (let i = 0; i < pages; i++) {
          const from = i * PER_PAGE + 1;
          const to = Math.min(members.length, (i + 1) * PER_PAGE);
          picks.push({ label: `Page ${i + 1}  \u00a77(slots ${from}-${to})`, run: () => rulesPageList(player, gi, i) });
        }
        picks.push({ label: "Back", run: () => rulesPageList(player, gi, p) });
        return showRows(player, jump, picks);
      },
    });
  }
  if (p < pages - 1) rows.push({ label: "Next page >>", run: () => rulesPageList(player, gi, p + 1) });
  rows.push({ label: "Back", run: () => rulesGroupsMenu(player) });
  return showRows(player, form, rows);
}

async function rulesAllPage(player, gi) {
  const cfg = getCfg(player);
  const group = cfg.groups[gi];
  const form = new ActionFormData()
    .title(`Rules - ${group.name}`)
    .body("This group collects \u00a7fevery item\u00a7r, so it has no fixed list.\n\u00a77Pick a base rule to give it a list you can edit.");
  return showRows(player, form, [
    { label: "Change base rule", run: () => presetPicker(player, gi) },
    { label: "Back", run: () => rulesGroupsMenu(player) },
  ]);
}

async function addRuleMenu(player, gi) {
  const cfg = getCfg(player);
  const group = cfg.groups[gi];
  if (!group) return rulesGroupsMenu(player);
  const form = new ActionFormData()
    .title(`Add to ${group.name}`)
    .body(`${ruleCount(player, group, gi)} in this group.`);
  return showRows(player, form, [
    {
      label: "Add held item",
      run: () => {
        const held = heldItem(player);
        if (!held) {
          player.sendMessage("\u00a7eHold the item you want to add first");
          return addRuleMenu(player, gi);
        }
        addMember(player, gi, held.typeId);
        return rulesPage(player, gi, 0);
      },
    },
    { label: "Fill from preset", run: () => presetPicker(player, gi) },
    { label: "Browse all items", run: () => browseLetters(player, gi) },
    { label: "Back", run: () => rulesPage(player, gi, 0) },
  ]);
}

async function presetPicker(player, gi) {
  const cfg = getCfg(player);
  const group = cfg.groups[gi];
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
  rows.push({ label: "Back", run: () => addRuleMenu(player, gi) });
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

async function browseLetters(player, gi) {
  const cfg = getCfg(player);
  const group = cfg.groups[gi];
  if (!group) return rulesGroupsMenu(player);
  const rules = rulesOf(player, gi);
  const groups = new Map();
  for (const id of CATALOG) {
    if (isRuleMember(group, rules, id)) continue;
    const L = letterOf(id);
    if (!groups.has(L)) groups.set(L, 0);
    groups.set(L, groups.get(L) + 1);
  }
  const form = new ActionFormData()
    .title(`Add to ${group.name} - browse`)
    .body(`${ruleCount(player, group, gi)} in this group. Pick a letter.`);
  const rows = [...groups.keys()].sort().map((L) => ({
    label: `${L}  \u00a77(${groups.get(L)})`,
    run: () => browseList(player, gi, L, 0),
  }));
  rows.push({ label: "Back", run: () => addRuleMenu(player, gi) });
  return showRows(player, form, rows);
}

async function browseList(player, gi, letter, page) {
  const cfg = getCfg(player);
  const group = cfg.groups[gi];
  if (!group) return rulesGroupsMenu(player);
  const grid = new SlotGrid(player, new ObservableString(`Add to ${group.name} - ${letter}`));
  let p = page;
  const draw = () => {
    const rules = rulesOf(player, gi);
    const rowsAll = prettySort(CATALOG.filter((id) => letterOf(id) === letter && !isRuleMember(group, rules, id)));
    const pages = Math.max(1, Math.ceil(rowsAll.length / PER_PAGE));
    p = Math.min(Math.max(0, p), pages - 1);
    grid.formTitle.setData(`Add to ${group.name} - ${letter} (${p + 1}/${pages})`);
    const slice = rowsAll.slice(p * PER_PAGE, (p + 1) * PER_PAGE);
    const full = group.preset !== "all" && effectiveGroup(group, rules).items.length >= MAX_RULES;
    grid.title.setData(
      full
        ? `\u00a7c${group.name} is full (${MAX_RULES} slots) - remove something first`
        : `${ruleCount(player, group, gi)}  |  page ${p + 1}/${pages}  |  tap a slot to add it`,
    );
    grid.sub.setData(`\u00a77Adding to ${group.name} (letter ${letter})`);
    grid.setSlots(
      slice.map((id) => ({
        tooltip: `+ ${prettyId(id)}`,
        src: iconFor(id),
        onClick: () => {
          if (full) return;
          addMember(player, gi, id);
          draw();
        },
      })),
    );
    grid.setRow(grid.navCells, [
      {
        label: p > 0 ? "<< Prev" : "",
        visible: p > 0,
        onClick: () => {
          p -= 1;
          draw();
        },
      },
      { label: "", visible: false },
      {
        label: p < pages - 1 ? "Next >>" : "",
        visible: p < pages - 1,
        onClick: () => {
          p += 1;
          draw();
        },
      },
    ]);
    grid.setRow(grid.footCells, [{ label: "Back to letters", onClick: () => grid.then(() => browseLetters(player, gi)) }]);
  };
  draw();
  return grid.show();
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
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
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
  form.button("Rules");
  form.button("Settings");
  form.button("Close");
  const res = await form.show(player);
  if (res.canceled) return;
  const rulesIndex = 1 + cfg.groups.length;
  if (res.selection === rulesIndex + 2) return;
  if (res.selection === rulesIndex + 1) return settingsMenu(player);
  if (res.selection === rulesIndex) return rulesGroupsMenu(player);
  const view = res.selection === 0 ? "all" : cfg.groups[res.selection - 1]?.name;
  if (!view) return;
  setView(player, view);
  setQuery(player, "");
  setPage(player, 0);
  // native chest view; the script form grid is the fallback when the container
  // entity cannot be spawned (or there is nothing to show yet)
  if (!setDownBackpack(player, false)) return pageMenu(player);
  return undefined;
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
    // destroying it (nothing is deleted unless deleteUnmatched says so)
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
        if (store > 0) addStored(player, key, store);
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

  // Console friendly trigger: crouch + Jump (crouch + A on an Xbox) sets the
  // backpack down as a real container entity; the player then taps it for the
  // vanilla chest screen. Double-tap crouch opens the groups / rules menu.
  const sneakTaps = new Map();
  world.afterEvents.playerButtonInput?.subscribe((event) => {
    try {
      const player = event.player;
      if (!player) return;
      if (String(event.newButtonState) !== "Pressed") return;
      if (!isWearingBackpack(player)) return;
      const button = String(event.button);
      if (button === "Jump") {
        if (!player.isSneaking) return;
        openBackpackChest(player);
        return;
      }
      if (button === "Sneak") {
        const now = Date.now();
        const last = sneakTaps.get(player.id) ?? 0;
        sneakTaps.set(player.id, now);
        if (now - last <= 400) {
          sneakTaps.set(player.id, 0);
          openBackpackMenu(player);
        }
      }
    } catch {
      /* ignore */
    }
  });

  // Closing the chest screen (or the entity going away) folds the remaining
  // items back into the virtual storage.
  world.afterEvents.entityContainerClosed?.subscribe((event) => {
    try {
      if (event.entity?.typeId === CHEST_ENTITY) absorbChest(event.entity, false);
    } catch {
      /* ignore */
    }
  });

  // If the set-down backpack somehow dies (it is set up to take no damage),
  // never drop the contents on the floor: fold them back into storage.
  world.afterEvents.entityDie?.subscribe((event) => {
    try {
      const ent = event.deadEntity;
      if (ent?.typeId === CHEST_ENTITY) absorbChest(ent, false);
    } catch {
      /* ignore */
    }
  });

  // A backpack entity left in the world from a previous session is picked up
  // again as soon as its owner joins.
  world.afterEvents.playerSpawn?.subscribe((event) => {
    try {
      if (event.initialSpawn === false) return;
      sweepChests(event.player);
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
