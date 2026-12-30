// Pure storage + rule logic for the Storage Box. No Minecraft imports so it can
// be unit tested in Node (tests/run.mjs).

export const PRESET_NAMES = ["all", "wood", "ore", "food", "misc", "build", "tools", "blocks"];

const PRESET_LABELS = {
  all: "All items",
  wood: "Trees",
  ore: "Ore",
  food: "Food",
  misc: "Misc",
  build: "Build / Redstone",
  tools: "Tools",
  blocks: "Blocks",
};

// legacy matchers kept so old group presets and configs still classify the same
const GEMS = (id) => /(diamond|emerald|amethyst|lapis|redstone|quartz|glowstone|coal)/.test(id) && !/_ore$/.test(id);
const ORES = (id) => /(_ore$|^minecraft:raw_|_ingot$|_nugget$|ancient_debris|netherite)/.test(id);

const PRESETS = {
  all: () => true,
  wood: (id) =>
    /(_log|_wood|planks|_fence|_gate|_door|_trapdoor|_sign|_boat|_sapling|_propagule|_leaves)$/.test(id) ||
    // tree starters that are not named *_sapling: azalea / flowering azalea / flowered azalea leaves
    /^minecraft:(azalea|flowering_azalea|azalea_leaves_flowered)$/.test(id) ||
    /planks|_fence|_gate|_door|_trapdoor|_sign|_boat/.test(id) ||
    /^minecraft:(stick|chest|barrel|crafting_table|oak_log|spruce_log|birch_log|jungle_log|acacia_log|dark_oak_log|mangrove_log|cherry_log|pale_oak_log)$/.test(id),
  // "ore" is the union of the old gems + ores groups (legacy ids map to it)
  ore: (id) => GEMS(id) || ORES(id),
  gems: GEMS,
  ores: ORES,
  food: (id) =>
    /(apple|bread|carrot|potato|beetroot|wheat|melon|pumpkin|cake|cookie|beef|pork|chicken|mutton|cod|salmon|stew|pie|berry|honey|egg|milk|kelp|dried_kelp)/.test(id),
  misc: (id) =>
    /(bone|feather|leather|string|gunpowder|ender_pearl|blaze_rod|spider_eye|slime_ball|ghast_tear|magma_cream|rotten_flesh|wool|rabbit_hide|phantom_membrane|ink_sac|glow_ink_sac|paper|^minecraft:(book|sugar|egg|clay_ball|flint|saddle|name_tag|nautilus_shell|heart_of_the_sea|shulker_shell|nether_star|totem_of_undying|music_disc.*)$|_dye$|prismarine_crystals?|amethyst_shard|echo_shard|disc_fragment|magma_block|_carpet$|glazed_terracotta|terracotta|_concrete)/.test(id),
  build: (id) =>
    /(piston|observer|dispenser|dropper|hopper|redstone|repeater|comparator|lever|daylight_detector|note_block|^minecraft:tnt$|tripwire|slime_block|honey_block|scaffolding|ladder|_rail$|iron_bars|^minecraft:chain$|lightning_rod|target$)/.test(id),
  tools: (id) =>
    /(pickaxe|_axe$|_shovel$|_hoe$|_sword$|shears|flint_and_steel|^minecraft:bow$|crossbow|fishing_rod|trident|spyglass|^minecraft:brush$|shield|bucket|compass|^minecraft:clock$|^minecraft:lead$|name_tag|^minecraft:mace$|_helmet$|_chestplate$|_leggings$|_boots$|elytra)/.test(id),
  blocks: (id) =>
    /(stone|granite|diorite|andesite|deepslate|tuff|calcite|dirt|grass_block|podzol|mycelium|mud|clay|sand|gravel|netherrack|basalt|blackstone|end_stone|purpur|terracotta|concrete|obsidian|prismarine|bricks)/.test(id) &&
    !/redstone|_ore$|pickaxe|_axe$|_shovel$|_hoe$|_sword$|bucket|furnace|table|torch|lantern|button|lever|repeater|comparator|_helmet$|_chestplate$|_leggings$|_boots$|elytra/.test(id),
};

export const presetLabel = (preset) => PRESET_LABELS[preset] ?? preset;

export function matchPreset(id, preset) {
  // old configs used separate gems / ores groups; both now mean "ore"
  const key = preset === "gems" || preset === "ores" ? "ore" : preset;
  const fn = PRESETS[key];
  return fn ? fn(id) : false;
}

export const defaultConfig = () => ({
  collector: true,
  deleteUnmatched: false,
  ignore: [],
  max: {},
  groups: [
    { name: "Trees", preset: "wood", items: [] },
    { name: "Ore", preset: "ore", items: [] },
    { name: "Food", preset: "food", items: [] },
    { name: "Misc", preset: "misc", items: [] },
    { name: "Build", preset: "build", items: [] },
    { name: "Tools", preset: "tools", items: [] },
    { name: "Blocks", preset: "blocks", items: [] },
  ],
});

export const defaultBox = () => ({ items: {} });

export function inGroup(id, group) {
  if (group.items && group.items.includes(id)) return true;
  if (group.preset && group.preset !== "custom" && matchPreset(id, group.preset)) {
    // a group may exclude individual ids from its preset (backpack rule edits)
    return !(group.removed && group.removed.includes(id));
  }
  return false;
}

export function groupOf(id, cfg) {
  for (const g of cfg.groups) if (inGroup(id, g)) return g;
  return undefined;
}

export function groupTotals(box, cfg, group) {
  let items = 0;
  let total = 0;
  for (const [id, count] of Object.entries(box.items)) {
    if (group === "all" || inGroup(id, group)) {
      items++;
      total += count;
    }
  }
  return { types: items, total };
}

/**
 * Decide what happens to a picked-up item. Returns:
 *   { store, destroy, pass } counts.
 *   pass  -> leave the pickup alone so it lands in the normal inventory
 *   store -> quietly added to the box
 *   destroy -> deleted (does not meet the filter / over the max)
 */
export function applyPickup(box, cfg, id, amount) {
  const out = { store: amount, destroy: 0, pass: 0 };
  if (!cfg.collector) return { store: 0, destroy: 0, pass: amount };
  if (cfg.ignore.includes(id)) return { store: 0, destroy: 0, pass: amount };

  const group = groupOf(id, cfg);
  if (!group) {
    if (cfg.deleteUnmatched) return { store: 0, destroy: amount, pass: 0 };
    return { store: 0, destroy: 0, pass: amount };
  }

  const cap = Number.isFinite(cfg.max[id]) ? cfg.max[id] : Infinity;
  const current = box.items[id] ?? 0;
  const room = Math.max(0, cap - current);
  const store = Math.min(amount, room);
  const destroy = amount - store;
  return { store, destroy, pass: 0 };
}

export function addToBox(box, id, amount) {
  box.items[id] = (box.items[id] ?? 0) + amount;
  return box;
}

export function removeFromBox(box, id, amount) {
  const have = box.items[id] ?? 0;
  const take = Math.min(have, amount);
  const left = have - take;
  if (left > 0) box.items[id] = left;
  else delete box.items[id];
  return take;
}

// Sorted list of stacks for a menu page: biggest counts first, then id.
export function listItems(box, cfg, group, maxFor = () => 64) {
  const rows = [];
  for (const [id, count] of Object.entries(box.items)) {
    if (group !== "all" && !inGroup(id, group)) continue;
    const max = Math.max(1, maxFor(id) || 64);
    rows.push({ id, count, stacks: Math.ceil(count / max), max });
  }
  rows.sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
  return rows;
}

export function prettyId(id) {
  return id
    .replace(/^minecraft:/, "")
    .replace(/^utils:/, "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
