// Storybook catalogue for the preview page: one tab per addon object, each
// with static model snapshots and lazy "screens" (the action sequence that
// opens a given UI screen in the mock runtime).

const openBackpack = [
  { type: "reset" },
  { type: "wear_backpack" },
  { type: "open_backpack" },
];
// open the storage view, pick the Trees tab (61), then the cog (69) -> rules
const bpRulesGrid = [
  ...openBackpack,
  { type: "form_action", index: 61 },
  { type: "form_action", index: 69 },
];

export const OBJECTS = [
  {
    id: "backpack",
    name: "Aether Backpack",
    icon: "textures/items/backpack",
    summary: "Worn backpack: collects pickups, 7 groups + rules grids, 12-wide searchable storage UI.",
    models: ["backpack"],
    screens: [
      { id: "contents", title: "Backpack (storage view)", steps: [{ type: "reset" }, { type: "wear_backpack" }, { type: "open_backpack" }] },
      { id: "contents-ore", title: "Ore group view", steps: [...openBackpack, { type: "form_action", index: 62 }] },
      { id: "search", title: "Search box", steps: [...openBackpack, { type: "form_action", index: 72 }] },
      { id: "rules-ore", title: "Ore rules grid (cog on Ore view)", steps: [...openBackpack, { type: "form_action", index: 62 }, { type: "form_action", index: 69 }] },
      { id: "rules-grid", title: "Trees rules grid (cog on a group view)", steps: [...bpRulesGrid] },
      { id: "rules-search", title: "Rules grid search", steps: [...bpRulesGrid, { type: "form_action", index: 71 }] },
      { id: "rules-picker", title: "Catalogue picker (Add)", steps: [...bpRulesGrid, { type: "form_action", index: 61 }] },
      {
        id: "icon-test",
        title: "Icon grid test",
        steps: [{ type: "reset" }, { type: "wear_backpack" }, { type: "scriptevent", id: "utils:uitest" }],
      },
    ],
  },
  {
    id: "box",
    name: "Storage Box",
    icon: "textures/items/box",
    summary: "Placeable 27-slot container box with group filters and void options.",
    models: ["box"],
    screens: [
      { id: "groups", title: "Box menu", steps: [{ type: "reset" }, { type: "punch_box" }] },
      {
        id: "settings",
        title: "Box settings",
        steps: [
          { type: "reset" },
          { type: "punch_box" },
          { type: "form_custom_click", row: 3, col: 0 },
        ],
      },
    ],
  },
  {
    id: "jetpack",
    name: "Jetpack",
    icon: "textures/items/jetpack",
    summary: "Worn thruster pack: hold Jump in mid-air to boost (hud + physics, no form UI).",
    models: ["jetpack"],
    screens: [],
  },
  {
    id: "chunkloader",
    name: "Chunk Loader",
    icon: "textures/items/chunkloader",
    summary: "Chunk minion entity that keeps chunks loaded while it is placed.",
    models: ["chunkloader"],
    screens: [],
  },
  {
    id: "aquarium",
    name: "Aquarium",
    icon: "textures/items/aquarium",
    summary: "Bucket-placed jellyfish entity tank.",
    models: ["aquarium"],
    screens: [],
  },
  {
    id: "trashcan",
    name: "Trash Can",
    icon: "textures/items/trashcan",
    summary: "Deletes anything that goes in; entity model for the placed can.",
    models: ["trashcan"],
    screens: [],
  },
  {
    id: "omnitool",
    name: "Omni Tool",
    icon: "textures/items/omnitool",
    summary: "Builder dialogue (vanilla NPC dialogue, not a script form).",
    models: [],
    screens: [],
  },
  {
    id: "minerslantern",
    name: "Miner's Lantern",
    icon: "textures/items/minerslantern",
    summary: "Helmet/offhand light source.",
    models: [],
    screens: [],
  },
  {
    id: "lavaboots",
    name: "Lava Boots",
    icon: "textures/items/lavaboots",
    summary: "Fire/lava step protection boots.",
    models: [],
    screens: [],
  },
  {
    id: "netherhelmet",
    name: "Nether Helmet",
    icon: "textures/items/netherhelmet",
    summary: "Armor piece with utility effects.",
    models: [],
    screens: [],
  },
  {
    id: "machinegun",
    name: "Machine Gun",
    icon: "textures/items/machinegun",
    summary: "Rapid-fire gun item (burst logic only, no form UI).",
    models: [],
    screens: [],
  },
  {
    id: "tractortool",
    name: "Tractor Tool",
    icon: "textures/items/tractortool",
    summary: "Area breaking tool.",
    models: [],
    screens: [],
  },
  {
    id: "roadtool",
    name: "Road Tool",
    icon: "textures/items/roadtool",
    summary: "Paints roads with the highlight block.",
    models: [],
    screens: [],
  },
  {
    id: "goldendandelion",
    name: "Golden Dandelion",
    icon: "textures/items/goldendandelion",
    summary: "Special item, no UI.",
    models: [],
    screens: [],
  },
];

export function objectsIndex() {
  return OBJECTS.map((o) => ({
    id: o.id,
    name: o.name,
    summary: o.summary,
    icon: `/rp/${o.icon}.png`,
    models: o.models ?? [],
    screens: (o.screens ?? []).map((s) => ({ id: s.id, title: s.title })),
  }));
}

export function findScreen(objectId, screenId) {
  const obj = OBJECTS.find((o) => o.id === objectId);
  const screen = obj?.screens?.find((s) => s.id === screenId);
  return screen ?? null;
}
