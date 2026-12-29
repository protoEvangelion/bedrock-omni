// Component tests for the addon UI, driven through the same bridge the browser
// uses (preview harness). Run: node tests/preview/run-preview.mjs
import assert from "node:assert/strict";
import { register } from "node:module";

register("./preview-loader.mjs", import.meta.url);
const harness = await import("./harness.mjs");

const results = [];
const sleep = (ms = 15) => new Promise((r) => setTimeout(r, ms));

async function step(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  } catch (e) {
    results.push({ name, ok: false, error: e });
    console.log(`  FAIL  ${name}\n        ${e.message}`);
  }
}

const st = () => harness.previewState();
const form = () => st().form;
const snap = () => st().snapshot;
async function act(body) {
  const r = harness.previewAction(body);
  await sleep();
  return r;
}
async function clickAction(index) {
  const r = harness.previewAction({ type: "form_action", index });
  assert.ok(r.ok, `form_action failed: ${r.error}`);
  await sleep();
}
async function clickCustom(row, col) {
  const r = harness.previewAction({ type: "form_custom_click", row, col });
  assert.ok(r.ok, `custom click failed: ${r.error}`);
  await sleep();
}

// press a button in a CustomForm grid by label or slot tooltip
async function clickGrid(text) {
  const f = form();
  const rows = f.components.filter((c) => c.type === "row");
  for (const [ri, row] of rows.entries()) {
    for (const [ci, b] of (row.buttons ?? []).entries()) {
      if (b.visible === false) continue;
      const label = String(b.label ?? "").trim();
      const tip = String(b.tooltip ?? "").trim();
      if (label === text || tip === text || label.startsWith(text) || tip.startsWith(text)) {
        return clickCustom(ri, ci);
      }
    }
  }
  const seen = rows.flatMap((r) => (r.buttons ?? []).map((b) => `${String(b.label ?? "").trim()}|${String(b.tooltip ?? "").trim()}`));
  assert.ok(false, `no grid cell "${text}" in [${seen.join(", ")}]`);
}

// ---------------------------------------------------------------- Storage Box
await act({ type: "reset" });

await step("box: punch opens the groups modal in a 3-per-row grid", async () => {
  await act({ type: "punch_box" });
  const f = form();
  assert.equal(f.kind, "custom");
  assert.equal(f.title, "Storage Box");
  const rows = f.components.filter((c) => c.type === "row");
  assert.equal(rows.length, 4);
  assert.equal(rows[0].buttons.length, 3);
  const labels = rows.flatMap((r) => r.buttons.map((b) => b.label));
  assert.deepEqual(labels.slice(0, 9), [
    "All items",
    "Wood",
    "Gems",
    "Ores",
    "Food",
    "Misc",
    "Build",
    "Tools",
    "Blocks",
  ]);
  assert.deepEqual(labels.slice(9), ["Settings", "Close"]);
});

await step("box: no colour-code glyphs in custom form labels", async () => {
  const f = form();
  for (const c of f.components) {
    if (c.type === "row") {
      for (const b of c.buttons) assert.ok(!b.label.includes("\u00a7"), `label has section sign: ${b.label}`);
    } else if (c.text) assert.ok(!c.text.includes("\u00a7"), `text has section sign: ${c.text}`);
  }
});

await step("box: selecting a group updates view, name tag and chat", async () => {
  await clickCustom(2, 2); // Blocks
  assert.equal(form(), null, "custom form should close");
  const s = snap();
  assert.equal(s.box.nameTag, "Storage Box - Blocks");
  assert.ok(s.messages.some((m) => m.text.includes("View set to") && m.text.includes("Blocks")));
});

await step("box: sneak+tap opens the modal again and Settings has Back", async () => {
  await act({ type: "sneak_tap_box" });
  assert.equal(form().title, "Storage Box");
  await clickCustom(3, 0); // Settings
  const f = form();
  assert.equal(f.kind, "action");
  assert.equal(f.title, "Storage Box - Settings");
  assert.deepEqual(
    f.buttons.map((b) => b.text),
    [
      "Collector: ON",
      "Delete unmatched: OFF",
      "Ignore held item",
      "Max for held item",
      "Groups (8)",
      "Back",
    ],
  );
});

await step("box: Settings Back returns to the groups grid and Close closes it", async () => {
  await clickAction(5);
  const f = form();
  assert.equal(f.kind, "custom");
  assert.equal(f.title, "Storage Box");
  await clickCustom(3, 1); // Close
  assert.equal(form(), null);
});

await step("box: collector off lets pickups pass untouched", async () => {
  await act({ type: "reset" });
  await act({ type: "punch_box" });
  await clickCustom(3, 0); // Settings
  await clickAction(0); // Collector detail page
  assert.equal(form().title, "Collector");
  await clickAction(0); // Turn collector OFF
  assert.equal(form().title, "Storage Box - Settings");
  assert.equal(form().buttons[0].text, "Collector: OFF");
  await clickAction(5); // Back -> groups grid
  await clickCustom(3, 1); // Close
  assert.equal(form(), null);
  const before = snap().box.slots.reduce((n, s) => n + s.amount, 0);
  const r = await act({ type: "pickup", typeId: "minecraft:diamond", amount: 3 });
  assert.equal(r.cancel, false, "pickup should not be cancelled with collector off");
  const after = snap().box.slots.reduce((n, s) => n + s.amount, 0);
  assert.equal(after, before);
});

await step("box: delete unmatched ON removes ungrouped pickups", async () => {
  await act({ type: "reset" });
  await act({ type: "punch_box" });
  await clickCustom(3, 0); // Settings
  await clickAction(1); // Delete unmatched detail page
  assert.equal(form().title, "Delete unmatched");
  await clickAction(0); // Turn delete unmatched ON
  assert.equal(form().buttons[1].text, "Delete unmatched: ON");
  await clickAction(5); // Back
  await clickCustom(3, 1); // Close
  const before = snap().box.slots.reduce((n, s) => n + s.amount, 0);
  const r = await act({ type: "pickup", typeId: "minecraft:poppy", amount: 2 });
  assert.equal(r.cancel, true, "poppy should be intercepted");
  const counts = snap().box.slots.reduce((n, s) => n + s.amount, 0);
  assert.equal(counts, before, "poppy must not be added to the container");
});

await step("box: grouped pickup lands in the box container sorted", async () => {
  await act({ type: "reset" });
  const before = snap().box.slots.reduce((n, s) => n + s.amount, 0);
  const r = await act({ type: "pickup", typeId: "minecraft:piston", amount: 4 });
  assert.equal(r.cancel, true);
  const s = snap();
  const after = s.box.slots.reduce((n, x) => n + x.amount, 0);
  assert.equal(after, before + 4);
  const pistons = s.box.slots.filter((x) => x.id === "minecraft:piston").reduce((n, x) => n + x.amount, 0);
  assert.equal(pistons, 9);
  const ids = s.box.slots.map((x) => x.id);
  assert.deepEqual(ids, [...ids].sort(), "container must stay sorted by id");
});

// ---------------------------------------------------------------- Backpack
await step("backpack: open shows the group list and Settings", async () => {
  await act({ type: "reset" });
  await act({ type: "open_backpack" });
  const f = form();
  assert.equal(f.kind, "action");
  assert.equal(f.title, "Backpack");
  const labels = f.buttons.map((b) => b.text);
  assert.equal(labels[0], "All items  \u00a7a(active)");
  assert.ok(labels.includes("Blocks"));
  assert.ok(labels.includes("Settings"));
  assert.equal(labels[labels.length - 1], "Close");
});

// decode the chest form buttons the JSON-UI renders ("stack#NNdur#NN?rName")
function chestOf() {
  const f = form();
  if (!f || f.kind !== "action") return [];
  return f.buttons.map((b, slot) => {
    const raw = String(b.text ?? "");
    const m = /^stack#(\d+)dur#(\d+)\u00a7r([\s\S]*)$/.exec(raw);
    const rest = m ? m[3] : raw;
    const [name, ...lore] = rest.split("\n");
    return { slot, name: name.replace(/\u00a7r$/, ""), stack: m ? Number(m[1]) : 0, lore, icon: b.iconPath ?? null };
  });
}
const chestItems = () => chestOf().filter((s) => s.slot < 45 && s.icon);
const chestByName = (name) => chestOf().find((s) => s.name.startsWith(name));

await step("backpack: selecting Gems filters the chest grid to gems with item icons", async () => {
  await clickAction(2); // Gems
  const f = form();
  assert.equal(f.kind, "action", "contents renders as the chest form");
  assert.ok(String(f.title).includes("Backpack - Gems"), f.title);
  assert.equal(f.buttons.length, 54, "54 slot chest layout");
  assert.deepEqual(chestItems().map((s) => s.name), ["Diamond", "Redstone"]);
  assert.equal(chestByName("Diamond").icon, "textures/items/diamond");
  assert.equal(chestByName("Redstone").stack, 30);
  assert.ok(chestByName("Back to groups") && chestByName("Sort:") && chestByName("Search"), "control row");
});

await step("backpack: clicking a slot withdraws a stack and redraws the chest", async () => {
  await act({ type: "form_cancel" });
  await act({ type: "reset" });
  await act({ type: "open_backpack" });
  await clickAction(1); // Wood
  await clickAction(chestByName("Oak Log").slot);
  const s = snap();
  assert.equal(s.backpack.items["minecraft:oak_log"], 136, JSON.stringify(s.backpack.items));
  const invOak = s.player.inventory.find((i) => i.id === "minecraft:oak_log");
  assert.equal(invOak.amount, 64);
  assert.ok(chestByName("Oak Log").lore.some((l) => l.includes("136 in the backpack")), "chest redrew with the new count");
});

await step("backpack: unstackable item comes out as one item", async () => {
  await act({ type: "form_cancel" });
  await act({ type: "reset" });
  await act({ type: "open_backpack" });
  await clickAction(7); // Tools
  const shears = chestByName("Shears");
  assert.ok(shears, JSON.stringify(chestItems().map((s) => s.name)));
  assert.equal(shears.stack, 1);
  await clickAction(shears.slot);
  const s = snap();
  assert.equal(s.backpack.items["minecraft:shears"], undefined);
  assert.equal(s.player.inventory.find((i) => i.id === "minecraft:shears").amount, 1);
});

await step("backpack: 30 item types show as 30 icon slots in the chest grid", async () => {
  await act({ type: "form_cancel" });
  await act({ type: "reset" });
  const p = harness.__state.players[0];
  const many = {};
  const misc = [
    "bone", "feather", "leather", "string", "gunpowder", "ender_pearl", "blaze_rod", "spider_eye",
    "slime_ball", "ghast_tear", "magma_cream", "rotten_flesh", "wool", "rabbit_hide", "phantom_membrane",
    "ink_sac", "glow_ink_sac", "paper", "book", "sugar", "egg", "clay_ball", "flint", "saddle", "name_tag",
    "nautilus_shell", "heart_of_the_sea", "shulker_shell", "nether_star", "totem_of_undying",
  ];
  misc.forEach((id, i) => (many[`minecraft:${id}`] = 100 - i));
  p.setDynamicProperty("ut_bp_items", JSON.stringify(many));
  await act({ type: "wear_backpack" });
  await act({ type: "sneak", on: true });
  await act({ type: "button", button: "Jump" });
  assert.equal(form().title, "Backpack", "gesture opens the menu");
  await clickAction(0); // All items
  assert.equal(chestItems().length, 30, "30 item types on page 1");
  assert.ok(chestByName("Page 1/1"), JSON.stringify(chestOf().map((s) => s.name)));
  assert.equal(chestItems().find((s) => s.name === "Bone").stack, 99, "corner number clamps at 99");
  assert.equal(Object.keys(snap().backpack.items).length, 30, "storage untouched by browsing");
});

await step("backpack: settings toggle persists and collector off passes pickups", async () => {
  await act({ type: "form_cancel" });
  await act({ type: "reset" });
  await act({ type: "open_backpack" });
  let f = form();
  await clickAction(f.buttons.findIndex((b) => b.text === "Settings"));
  f = form();
  assert.equal(f.title, "Backpack - Settings");
  await clickAction(0); // collector off
  f = form();
  assert.equal(f.buttons[0].text, "Collector: OFF");
  await clickAction(f.buttons.findIndex((b) => b.text === "Back")); // Back
  assert.equal(form().title, "Backpack");
  await act({ type: "form_cancel" });
  const r = await act({ type: "pickup", typeId: "minecraft:diamond", amount: 4 });
  assert.equal(r.cancel, false);
  assert.equal(snap().backpack.items["minecraft:diamond"], 5, "diamond count unchanged");
});

await step("backpack: delete unmatched ON destroys ungrouped pickup", async () => {
  await act({ type: "reset" });
  await act({ type: "open_backpack" });
  let f = form();
  await clickAction(f.buttons.findIndex((b) => b.text === "Settings"));
  await clickAction(1); // delete unmatched ON
  f = form();
  assert.equal(f.buttons[1].text, "Delete unmatched: ON");
  await clickAction(f.buttons.findIndex((b) => b.text === "Back")); // Back
  await act({ type: "form_cancel" });
  const r = await act({ type: "pickup", typeId: "minecraft:poppy", amount: 1 });
  assert.equal(r.cancel, true);
  assert.equal(snap().backpack.items["minecraft:poppy"], undefined);
});

await step("backpack: grouped pickup merges counts (magma block + carpet in Misc)", async () => {
  await act({ type: "reset" });
  await act({ type: "wear_backpack" });
  const r1 = await act({ type: "pickup", typeId: "minecraft:magma_block", amount: 4 });
  assert.equal(r1.cancel, true);
  const r2 = await act({ type: "pickup", typeId: "minecraft:red_carpet", amount: 2 });
  assert.equal(r2.cancel, true);
  const s = snap();
  assert.equal(s.backpack.items["minecraft:magma_block"], 10);
  assert.equal(s.backpack.items["minecraft:red_carpet"], 10);
  assert.equal(s.backpack.worn, true);
});

// ---------------------------------------------------------------- backpack rules
await step("backpack: ignore held item lets the item pass to inventory", async () => {
  await act({ type: "reset" });
  await act({ type: "open_backpack" });
  await act({ type: "equip_hand", typeId: "minecraft:poppy" });
  let f = form();
  await clickAction(f.buttons.findIndex((b) => b.text === "Settings"));
  await clickAction(form().buttons.findIndex((b) => b.text === "Ignore held item"));
  f = form();
  assert.ok(snap().messages.some((m) => m.text.includes("Ignoring") && m.text.includes("Poppy")));
  await clickAction(f.buttons.findIndex((b) => b.text === "Collector: ON"));
  await clickAction(form().buttons.findIndex((b) => b.text === "Delete unmatched: OFF"));
  f = form();
  await clickAction(f.buttons.findIndex((b) => b.text === "Back"));
  await act({ type: "form_cancel" });
  const r = await act({ type: "pickup", typeId: "minecraft:poppy", amount: 2 });
  assert.equal(r.cancel, false, "ignored poppy must pass through");
});

await step("backpack: max held item caps storage and leaves overflow in the inventory", async () => {
  await act({ type: "form_cancel" });
  await act({ type: "reset" });
  await act({ type: "open_backpack" });
  await act({ type: "equip_hand", typeId: "minecraft:diamond" });
  let f = form();
  await clickAction(f.buttons.findIndex((b) => b.text === "Settings"));
  await clickAction(form().buttons.findIndex((b) => b.text === "Max for held item"));
  f = form();
  assert.equal(f.kind, "modal");
  await act({ type: "form_modal", values: ["5"] });
  f = form();
  assert.equal(f.title, "Backpack - Settings");
  await clickAction(f.buttons.findIndex((b) => b.text === "Back"));
  await act({ type: "form_cancel" });
  const r = await act({ type: "pickup", typeId: "minecraft:diamond", amount: 10 });
  assert.equal(r.cancel, false, "over-cap pickups pass to the inventory (nothing is deleted)");
  assert.equal(snap().backpack.items["minecraft:diamond"], 5, "cap keeps 5");
  assert.ok(snap().messages.some((m) => m.text.includes("cap reached")), JSON.stringify(snap().messages.slice(-2)));
});

await step("backpack: create custom group and add held item to it", async () => {
  await act({ type: "reset" });
  await act({ type: "open_backpack" });
  await act({ type: "equip_hand", typeId: "minecraft:poppy" });
  let f = form();
  await clickAction(f.buttons.findIndex((b) => b.text === "Settings"));
  await clickAction(form().buttons.findIndex((b) => b.text.startsWith("Groups")));
  f = form();
  assert.equal(f.title, "Backpack - Groups");
  await clickAction(f.buttons.findIndex((b) => b.text === "New group"));
  f = form();
  assert.equal(f.kind, "modal");
  await act({ type: "form_modal", values: ["Flowers", 0] });
  f = form();
  assert.ok(snap().messages.some((m) => m.text.includes('Group "Flowers" added')));
  
  await clickAction(form().buttons.findIndex((b) => b.text.startsWith("Groups")));
  // the held item is added through the Rules screen now
  await clickAction(form().buttons.findIndex((b) => b.text === "Edit rules"));
  f = form();
  assert.ok(f.buttons.some((b) => b.text.startsWith("Flowers")), JSON.stringify(f.buttons.map((b) => b.text)));
  await clickAction(f.buttons.findIndex((b) => b.text.startsWith("Flowers")));
  assert.equal(form().kind, "custom", "rules page is an icon grid");
  await clickGrid("+ Add item");
  await clickAction(form().buttons.findIndex((b) => b.text === "Add held item"));
  assert.ok(snap().messages.some((m) => m.text.includes("Added") && m.text.includes("Poppy") && m.text.includes("Flowers")));
  // leave the menus and verify the pickup is collected
  await act({ type: "form_cancel" });
  await act({ type: "pickup", typeId: "minecraft:poppy", amount: 2 });
  assert.equal(snap().backpack.items["minecraft:poppy"], 2);
});

// ---------------------------------------------------------------- orphan guard: box pickup skipped when backpack worn
await step("box: pickup routing is skipped while the backpack is worn", async () => {
  await act({ type: "reset" });
  await act({ type: "wear_backpack" });
  const r = await act({ type: "pickup", typeId: "minecraft:oak_log", amount: 5 });
  assert.equal(r.cancel, true);
  const s = snap();
  assert.equal(s.backpack.items["minecraft:oak_log"], 205);
  const boxOak = s.box.slots.filter((x) => x.id === "minecraft:oak_log").reduce((n, x) => n + x.amount, 0);
  assert.equal(boxOak, 104, "box container untouched");
});

// ---------------------------------------------------------------- summary
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} preview UI tests passed`);
if (failed.length) process.exit(1);
