// Storybook catalogue for the preview page: one tab per addon object, each
// with static model snapshots and lazy "screens" (the action sequence that
// opens a given UI screen in the mock runtime).

const openBackpack = [
  { type: "reset" },
  { type: "wear_backpack" },
  { type: "open_backpack" },
];
const bpContents = (view = "All items") => [
  { type: "reset" },
  { type: "wear_backpack" },
  { type: "scriptevent", id: "utils:bpform", message: view },
];

export const OBJECTS = [
  {
    id: "backpack",
    name: "Aether Backpack",
    icon: "textures/items/backpack",
    summary: "Worn backpack: collects pickups, 8 groups + rules, 12-wide searchable storage UI.",
    models: ["backpack"],
    screens: [
      { id: "groups", title: "Group menu", steps: openBackpack },
      { id: "contents", title: "Contents (chest form)", steps: bpContents("All items") },
      { id: "contents-gems", title: "Contents: Gems", steps: bpContents("Gems") },
      {
        id: "search",
        title: "Search box",
        steps: [...bpContents("All items"), { type: "form_action", index: 63 }],
      },
      {
        id: "settings",
        title: "Settings",
        steps: [...openBackpack, { type: "form_custom_click", row: 3, col: 1 }],
      },
      {
        id: "groups-admin",
        title: "Groups list",
        steps: [
          ...openBackpack,
          { type: "form_custom_click", row: 3, col: 1 },
          { type: "form_action", index: 4 },
        ],
      },
      {
        id: "rules-groups",
        title: "Rules groups",
        steps: [
          ...openBackpack,
          { type: "form_custom_click", row: 3, col: 1 },
          { type: "form_action", index: 4 },
          { type: "form_action", index: 1 },
        ],
      },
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
