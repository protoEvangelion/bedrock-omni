// End-to-end verification of the Aether Backpack (utils/bp/scripts/backpack.js)
// through the preview harness bridge - every menu, rule, edge case.
// Run: node tests/preview/run-backpack.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { register } from "node:module";

register("./preview-loader.mjs", import.meta.url);
const harness = await import("./harness.mjs");
const { ItemStack, EquipmentSlot } = await import("@minecraft/server");
const { matchPreset, defaultConfig, groupOf } = await import("../../utils/bp/scripts/boxdata.js");
const { CATALOG } = await import("../../utils/bp/scripts/catalog.js");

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
const msgs = () => snap().messages.map((m) => m.text);
const P = () => harness.__state.players[0];

async function act(body) {
  const r = harness.previewAction(body);
  await sleep();
  return r;
}

// cancel any leftover form, then rebuild the default scenario
async function fresh() {
  if (st().form) harness.previewAction({ type: "form_cancel" });
  await sleep(5);
  await act({ type: "reset" });
}

async function click(text) {
  const f = form();
  assert.ok(f, `no form open when clicking "${text}"`);
  if (f.kind === "custom") {
    const rows = customRows();
    let hit = null;
    for (const [ri, row] of rows.entries()) {
      for (const b of row) {
        if (!b.visible) continue;
        if (b.label === text || b.tip === text) hit = { ri, b };
      }
    }
    if (!hit) {
      for (const [ri, row] of rows.entries()) {
        for (const b of row) {
          if (!b.visible) continue;
          if (b.label.startsWith(text) || b.tip.startsWith(text)) hit = hit ?? { ri, b };
        }
      }
    }
    assert.ok(hit, `no slot/button "${text}" in [${slots().map((s) => s.tip).concat(buttonTexts()).join(" | ")}]`);
    const r = harness.previewAction({ type: "form_custom_click", row: hit.ri, col: hit.b.col });
    assert.ok(r.ok, `click "${text}" failed: ${r.error}`);
    await sleep(25);
    return;
  }
  const names = f.buttons.map((b) => {
    const raw = String(b.text ?? "");
    const m = /^stack#\d+dur#\d+\u00a7r([\s\S]*)$/.exec(raw);
    return m ? m[1].split("\n")[0].replace(/\u00a7r$/, "") : raw;
  });
  let idx = names.findIndex((n) => n === text);
  if (idx < 0) idx = names.findIndex((n) => n.startsWith(text));
  assert.ok(idx >= 0, `no button "${text}" in [${names.join(" | ")}]`);
  const r = harness.previewAction({ type: "form_action", index: idx });
  assert.ok(r.ok, `click "${text}" failed: ${r.error}`);
  await sleep();
}

// ---- chest form decoding (labels are "stack#NNdur#NN?rName?r" for the JSON-UI)
const CHEST_MARK = /\u00a7c\u00a7h\u00a7e\u00a7s\u00a7t\u00a7\d\u00a7\d\u00a7r/g;
function title() {
  return String(form()?.title ?? "").replace(CHEST_MARK, "");
}
function chestSlots() {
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
const plain = (t) => String(t ?? "").replace(/\u00a7./g, "");
const CHEST_PAGE = 60;
const CHEST_SLOTS = 76;
const chestItems = () => chestSlots().filter((s) => s.slot < CHEST_PAGE && s.icon);
const chestNames = () => chestItems().map((s) => s.name);
const chestControl = (name) => chestSlots().find((s) => s.name.startsWith(name));
const chestAt = (slot) => chestSlots().find((s) => s.slot === slot) ?? { name: "", lore: [], icon: null };
async function clickSlot(slot) {
  const r = harness.previewAction({ type: "form_action", index: slot });
  assert.ok(r.ok, `click slot ${slot} failed: ${r.error}`);
  await sleep();
}

// visible rows of a CustomForm grid: [{row, col, label, tip, src}] for every cell
function customRows() {
  const f = form();
  if (!f || f.kind !== "custom") return [];
  const rows = [];
  for (const c of f.components) {
    if (c.type !== "row") continue;
    rows.push(
      (c.buttons ?? []).map((b, col) => ({
        col,
        label: String(b.label ?? "").trim(),
        tip: String(b.tooltip ?? "").trim(),
        src: b.image?.imageSrc ?? null,
        visible: b.visible !== false,
        disabled: !!b.disabled,
      })),
    );
  }
  return rows;
}

// icon slots only (icon-only cells carry their text in the tooltip)
function slots() {
  const out = [];
  customRows().forEach((row, ri) => {
    for (const b of row) if (b.visible && b.label === "" && b.tip) out.push({ ...b, row: ri });
  });
  return out;
}

function slotTips() {
  return slots().map((s) => s.tip);
}

function buttonTexts() {
  const f = form();
  if (!f) return [];
  if (f.kind === "custom") {
    const out = [];
    for (const row of customRows()) for (const b of row) if (b.visible && b.label) out.push(b.label);
    return out;
  }
  return f.buttons.map((b) => b.text);
}

async function open() {
  await fresh();
  await act({ type: "open_backpack" });
  assert.ok(String(title()).startsWith("Backpack"), "backpack menu should open");
}

// legacy script form contents view of a group (/scriptevent utils:bpform);
// this is the fallback the addon uses when the container entity cannot be set down
async function formView(group = "All items", restart = true) {
  if (restart) await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: group });
}

function setCounts(obj) {
  P().setDynamicProperty("ut_bp_items", typeof obj === "string" ? obj : JSON.stringify(obj));
}
function setCfg(obj) {
  P().setDynamicProperty("ut_bp_cfg", typeof obj === "string" ? obj : JSON.stringify(obj));
}

// Raw stored config (no defaults merged in), for asserting persistence.
function H_CFG() {
  const raw = P().getDynamicProperty("ut_bp_cfg");
  if (!raw) return require_cfg();
  const parsed = JSON.parse(raw);
  parsed.ignore = parsed.ignore ?? [];
  parsed.max = parsed.max ?? {};
  return parsed;
}

// Resolve a group's rule list the way the addon does (preset + added - removed),
// using snapshot data so the test never trusts the code under test blindly.
function memberIds(groupName) {
  const cfg = snap().backpack.cfg ?? require_cfg();
  const gi = cfg.groups.findIndex((g) => g.name === groupName);
  if (gi < 0) return [];
  const g = cfg.groups[gi];
  const rules = snap().backpack.rules[gi] ?? { a: [], r: [] };
  const set = new Set(rules.a);
  if (g.preset && g.preset !== "custom" && g.preset !== "all") {
    for (const id of CATALOG) if (matchPreset(id, g.preset)) set.add(id);
  }
  for (const id of rules.r) set.delete(id);
  return [...set];
}

// ============================================================ A. wearing + entry
await step("A1: not wearing -> scriptevent utils:backpack opens nothing", async () => {
  await fresh();
  await act({ type: "scriptevent", id: "utils:backpack" });
  assert.equal(form(), null);
});

await step("A2: wearing -> scriptevent utils:backpack opens the backpack view", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:backpack" });
  assert.ok(String(title()).startsWith("Backpack - "), title());
});

await step("A3: wearing + sneak-interact with a full hand does NOT open the menu", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "equip_hand", typeId: "minecraft:diamond", amount: 1 });
  const r = await act({ type: "interact_block", x: 0, y: 99, z: 2, sneak: true });
  assert.equal(r.ok, true);
  assert.equal(form(), null, "held item must block the open gesture");
});

await step("A4: backpack removed -> sneak-interact with empty hand does nothing", async () => {
  await fresh();
  await act({ type: "clear_hand" });
  await act({ type: "interact_block", x: 0, y: 99, z: 2, sneak: true });
  assert.equal(form(), null);
});

await step("A5: backpack view has the group sidebar with the active view marked", async () => {
  await open();
  const f = form();
  assert.equal(f.kind, "action");
  assert.equal(chestAt(60).name, "All items *", "active view marked in the sidebar");
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => chestAt(60 + i).name.replace(" *", "")),
    ["All items", "Trees", "Ore", "Food", "Misc", "Build", "Tools", "Blocks", " "],
  );
  assert.equal(chestAt(69).name, " ", "no cog on All items");
  assert.equal(form().buttons.length, 76 + 36, "76 buttons + the player's inventory");
});

await step("A6: cancelling the backpack view closes everything", async () => {
  await open();
  await act({ type: "form_cancel" });
  assert.equal(form(), null);
});

// ============================================================ B. chest grid
await step("B1: contents is a 76 button chest form: 60 slots (12 wide) + sidebar + 5 controls", async () => {
  await formView();
  const f = form();
  assert.equal(f.kind, "action", "contents renders through the chest JSON-UI");
  assert.equal(title(), "Backpack - All items");
  assert.equal(f.buttons.length, CHEST_SLOTS + 36, "76 slots + the player's 36 inventory buttons");
  const items = chestItems();
  assert.equal(items[0].name, "Oak Log", "default sort is count high-low");
  assert.equal(items[0].stack, 64, "one storage slot holds at most 64 items");
  assert.equal(items[0].icon, "textures/blocks/log_oak");
  const bread = items.find((s) => s.name === "Bread");
  assert.equal(bread.stack, 9);
  assert.equal(bread.icon, "textures/items/bread");
  const oak = items.find((s) => s.name === "Oak Log");
  assert.ok(oak.lore.some((l) => l.includes("200 in the backpack")), JSON.stringify(oak.lore));
  // 200 oak logs = 4 slots (64/64/64/8), 130 stone = 3 slots (64/64/2)
  assert.deepEqual(
    items.filter((s) => s.name === "Oak Log").map((s) => s.stack),
    [64, 64, 64, 8],
  );
  assert.deepEqual(
    items.filter((s) => s.name === "Stone").map((s) => s.stack),
    [64, 64, 2],
  );
  assert.equal(items.length, 16, "16 slots for the 11 seeded item types");
  assert.ok(chestControl("Sort"), "sort control");
  assert.ok(chestControl("Search"), "search control");
  assert.equal(chestAt(73).name, "1/1", "page control");
});

await step("B1b: clicking each inventory button 76..111 stores that exact container slot", async () => {
  await fresh();
  const inv = P().inventory;
  for (let i = 0; i < inv.size; i++) inv.setItem(i, undefined);
  const ids = [];
  for (let i = 0; i < 36; i++) {
    const id = `minecraft:slot_test_${String(i).padStart(2, "0")}`;
    ids.push(id);
    inv.setItem(i, new ItemStack(id, i + 1));
  }
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  assert.equal(form().buttons.length, CHEST_SLOTS + 36, "76 layout + 36 inventory buttons");
  // 76..84 = hotbar (container 0..8), 85..111 = main inventory (container 9..35)
  for (let i = 0; i < 36; i++) {
    await clickSlot(76 + i);
    const s = snap();
    assert.equal(s.backpack.items[ids[i]], i + 1, `button ${76 + i} must store container slot ${i}`);
    assert.equal(s.player.inventory.some((it) => it.id === ids[i]), false, `${ids[i]} left the inventory`);
    assert.equal(s.player.inventory.filter((it) => it.id.startsWith("minecraft:slot_test_")).length, 35 - i, "only that slot moved");
  }
  const stored = Object.keys(snap().backpack.items).filter((k) => k.startsWith("minecraft:slot_test_"));
  assert.equal(stored.length, 36, JSON.stringify(stored));
  assert.equal(snap().errors.length, 0, JSON.stringify(snap().errors));
});

await step("B1c: 76 layout JSON-UI binds collection_index 76..111 to clickable form buttons", async () => {
  const raw = fs.readFileSync(new URL("../../utils/rp/ui/chest_server_form.json", import.meta.url), "utf8");
  const json = JSON.parse(raw.replace(/\/\/.*$/gm, ""));
  const tpl = JSON.stringify(json.bp_template);
  assert.ok(tpl.includes("inventory_grid@chest_ui.bp_inv_grid"), "bp_template draws the clickable inventory grid");
  assert.ok(tpl.includes("inventory_hotbar@chest_ui.bp_inv_hotbar"), "bp_template draws the clickable hotbar row");
  assert.ok(!tpl.includes("chest_ui_inventory_system.inventory_items"), "static (non clickable) main inventory rows are gone");
  assert.ok(!tpl.includes("chest_ui_inventory_system.hotbar_items"), "static (non clickable) hotbar row is gone");
  assert.ok(tpl.includes("chest_ui_inventory_system.inventory_label"), "the inventory label stays");
  const panel = JSON.stringify(json["bp_inv_button@chest_ui.inventory_item_panel"]);
  assert.ok(panel && panel.includes("[18,18]"), "bp_inv_button sizes a cell to 18x18");
  assert.ok(raw.includes("\"bp_inv_button@chest_ui.inventory_item_panel\": {"), "bp_inv_button inherits chest_ui.inventory_item_panel");
  assert.equal(json["inventory_item@common.button"]["$pressed_button_name"], "button.form_button_click");
  const indices = (name) => {
    const row = json[name];
    assert.ok(row, `${name} exists`);
    assert.equal(row.collection_name, "form_buttons", `${name} is bound to the form button collection`);
    return row.controls.map((c) => {
      const [key, val] = Object.entries(c)[0];
      assert.ok(key.endsWith("@chest_ui.bp_inv_button"), `${name}: ${key} is a clickable inventory cell`);
      return val.collection_index;
    });
  };
  const range = (from, n) => Array.from({ length: n }, (_, i) => from + i);
  // hotbar row: 76..84 = hotbar slots 0..8 (left to right)
  assert.deepEqual(indices("bp_inv_hotbar"), range(76, 9));
  // main inventory: three 9 wide rows 85..111 = container slots 9..35
  assert.deepEqual(indices("bp_inv_row_85"), range(85, 9));
  assert.deepEqual(indices("bp_inv_row_94"), range(94, 9));
  assert.deepEqual(indices("bp_inv_row_103"), range(103, 9));
  assert.deepEqual(json.bp_inv_grid.controls.map((c) => Object.entries(c)[0][0]), [
    "row1@chest_ui.bp_inv_row_85",
    "row2@chest_ui.bp_inv_row_94",
    "row3@chest_ui.bp_inv_row_103",
  ]);
});
await step("B2: sidebar switches the view and marks the active group", async () => {
  await formView("All items");
  await click("Ore");
  assert.equal(title(), "Backpack - Ore");
  assert.deepEqual(chestNames().sort(), ["Diamond", "Iron Ingot", "Redstone"]);
  assert.equal(chestAt(62).name, "Ore *");
  assert.equal(chestAt(69).name, "Rules - Ore");
  await click("All items");
  assert.ok(title().startsWith("Backpack - All items"));
  assert.equal(chestAt(60).name, "All items *");
});

await step("B3: paging counts slots: 100 types x 100 = 200 slots = 4 pages, last page shorter", async () => {
  await fresh();
  const many = {};
  for (let i = 0; i < 100; i++) many[`minecraft:item_${String(i).padStart(2, "0")}`] = 100;
  setCounts(many);
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  // 100 items each split into 64 + 36 = 2 slots -> 200 slots, 60 per page
  assert.equal(chestAt(73).name, "1/4", JSON.stringify(chestSlots().map((s) => s.name)));
  assert.equal(chestAt(70).name, " ", "no prev on page 1");
  assert.equal(chestAt(74).name, ">>");
  assert.equal(chestItems().length, 60);
  await click(">>");
  assert.equal(chestAt(73).name, "2/4");
  assert.equal(chestAt(70).name, "<<");
  assert.equal(chestItems().length, 60);
  await click(">>");
  assert.equal(chestAt(73).name, "3/4");
  assert.equal(chestItems().length, 60);
  await click(">>");
  assert.equal(chestAt(73).name, "4/4");
  assert.equal(chestItems().length, 20, "200 = 3 x 60 + 20");
  assert.equal(chestAt(74).name, " ", "no next on the last page");
  await click("<<");
  assert.equal(chestAt(73).name, "3/4");
});

await step("B4: switching group resets the page to 1", async () => {
  await fresh();
  const many = {};
  for (let i = 0; i < 70; i++) many[`minecraft:oak_plank_${i}`] = 100 - i;
  many["minecraft:diamond"] = 5;
  setCounts(many);
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  await click(">>");
  assert.ok(chestControl("2/2"));
  await act({ type: "scriptevent", id: "utils:bpform", message: "Ore" });
  assert.ok(chestControl("1/1"));
  assert.deepEqual(chestNames(), ["Diamond"]);
});

await step("B5: stale ut_bp_page beyond the last page is clamped", async () => {
  await fresh();
  setCounts({ "minecraft:diamond": 3 });
  P().setDynamicProperty("ut_bp_page", 99);
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "Ore" });
  assert.ok(chestControl("1/1"));
  assert.equal(snap().backpack.page, 0, "clamped page is written back");
});

await step("B6: empty group shows no item slots and says so in the title", async () => {
  await fresh();
  setCounts({ "minecraft:oak_log": 5 });
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "Ore" });
  assert.equal(chestItems().length, 0, "no item slots in an empty group");
  assert.equal(title(), "Backpack - Ore (empty)");
  assert.ok(chestControl("Sort"), "controls still there");
  await click("All items");
  assert.ok(title().startsWith("Backpack - All items"));
});

await step("B7: cancelling the chest form closes everything", async () => {
  await formView("Ore");
  await act({ type: "form_cancel" });
  assert.equal(form(), null);
});

await step("B8: Sort control cycles all four orders, persists, and resets the page", async () => {
  await formView("All items");
  assert.equal(chestItems()[0].name, "Oak Log", "count high-low is the default");
  await click("Sort");
  assert.ok(chestControl("Sort"));
  assert.equal(chestItems()[0].name, "Shears", "count low-high next");
  await click("Sort");
  assert.equal(chestItems()[0].name, "Bread", "name A-Z next");
  await click("Sort");
  assert.equal(chestItems()[0].name, "Stone", "name Z-A next");
  await act({ type: "form_cancel" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  assert.equal(chestItems()[0].name, "Stone", "sort mode persists");
  await click("Sort");
  assert.equal(chestItems()[0].name, "Oak Log", "back to count high-low");
  const many = {};
  for (let i = 70; i > 0; i--) many[`minecraft:item_${String(i).padStart(2, "0")}`] = 64;
  setCounts(many);
  await act({ type: "form_cancel" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  await click(">>");
  assert.ok(chestControl("2/2"));
  await click("Sort");
  assert.ok(chestControl("1/2"), "sorting returns to page 1");
});

await step("B9: stored caps and ignore stay in force without a settings screen", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = require_cfg();
  cfg.max = { "minecraft:diamond": 6 };
  cfg.ignore = ["minecraft:poppy"];
  setCfg(cfg);
  const capped = await act({ type: "pickup", typeId: "minecraft:diamond", amount: 4 });
  assert.equal(capped.cancel, false, "over the cap the pickup stays with the player");
  assert.equal(snap().backpack.items["minecraft:diamond"], 5, "cap keeps the stored 5");
  assert.ok(msgs().some((m) => m.includes("cap reached")), JSON.stringify(msgs().slice(-3)));
  const ignored = await act({ type: "pickup", typeId: "minecraft:poppy", amount: 1 });
  assert.equal(ignored.cancel, false, "ignored item passes to the inventory");
  assert.equal(snap().backpack.items["minecraft:poppy"], undefined);
});

// ============================================================ C. withdraw
await step("C1: taking a slot takes a full stack and updates counts + chat", async () => {
  await formView();
  await click("Oak Log");
  const s = snap();
  assert.equal(s.backpack.items["minecraft:oak_log"], 136);
  assert.equal(s.player.inventory.find((i) => i.id === "minecraft:oak_log").amount, 64);
  assert.ok(msgs().some((m) => m.includes("Took") && m.includes("Oak Log x64")));
  assert.equal(title(), "Backpack - All items", "the chest redraws after a click");
  const oak = chestItems().find((s2) => s2.name === "Oak Log");
  assert.ok(oak.lore.some((l) => l.includes("136 in the backpack")), JSON.stringify(oak.lore));
});

await step("C2: withdraw tops up an existing partial stack before using a new slot", async () => {
  await formView();
  const inv = P().inventory;
  inv.setItem(0, new ItemStack("minecraft:oak_log", 50));
  await click("Oak Log");
  const invOak = [];
  for (let i = 0; i < inv.size; i++) {
    const it = inv.getItem(i);
    if (it?.typeId === "minecraft:oak_log") invOak.push({ slot: i, amount: it.amount });
  }
  const total = invOak.reduce((n, x) => n + x.amount, 0);
  assert.equal(total, 50 + 64, `inventory oak total ${total}`);
  assert.equal(snap().backpack.items["minecraft:oak_log"], 136);
});

await step("C3: full inventory keeps the items and tells the player", async () => {
  await formView();
  const inv = P().inventory;
  for (let i = 0; i < inv.size; i++) inv.setItem(i, new ItemStack(`minecraft:item_${i}`.replace(/[0-9]/g, (d) => "abcdefghij"[d]), 1));
  await click("Oak Log");
  assert.equal(snap().backpack.items["minecraft:oak_log"], 200, "nothing withdrawn");
  assert.ok(msgs().some((m) => m.includes("Inventory full")), JSON.stringify(msgs().slice(-3)));
});

await step("C4: partial room - fills what fits, keeps the rest, reports the real amount", async () => {
  await formView();
  const inv = P().inventory;
  for (let i = 0; i < 35; i++) inv.setItem(i, new ItemStack(`minecraft:item_${"abcdefghij"[Math.floor(i / 10)]}${i % 10}`, 1));
  inv.setItem(35, new ItemStack("minecraft:oak_log", 60));
  await click("Oak Log");
  const s = snap();
  assert.equal(s.backpack.items["minecraft:oak_log"], 196, "only 4 could fit");
  assert.ok(msgs().some((m) => m.includes("Took") && m.includes("Oak Log x4")), JSON.stringify(msgs().slice(-3)));
});

await step("C5: unstackable withdraw takes one and reports one", async () => {
  await formView("Tools");
  await click("Shears");
  const s = snap();
  assert.equal(s.backpack.items["minecraft:shears"], undefined, "count deleted when empty");
  assert.equal(s.player.inventory.find((i) => i.id === "minecraft:shears").amount, 1);
  assert.ok(msgs().some((m) => m.includes("Took") && m.includes("Shears x1")));
});

await step("C6: taking the last of a type removes its slot", async () => {
  await formView("Ore");
  await click("Diamond");
  assert.equal(snap().backpack.items["minecraft:diamond"], undefined);
  assert.deepEqual(chestNames(), ["Redstone", "Iron Ingot"]);
});

await step("C7: item with maxAmount 1 withdraws exactly 1 (diamond sword)", async () => {
  await fresh();
  setCounts({ "minecraft:diamond_sword": 4 });
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "Tools" });
  await click("Diamond Sword");
  assert.equal(snap().backpack.items["minecraft:diamond_sword"], 3);
  assert.equal(snap().player.inventory.find((i) => i.id === "minecraft:diamond_sword").amount, 1);
});

await step("C8: 130 of an item is 3 slots (64/64/2); clicking takes 64 and redraws 64+2", async () => {
  await fresh();
  setCounts({ "minecraft:stone": 130 });
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  const slots = () => chestItems().filter((s) => s.name === "Stone");
  assert.deepEqual(slots().map((s) => s.stack), [64, 64, 2], "full 64s first, remainder last");
  assert.ok(slots().every((s) => s.lore.some((l) => l.includes("130 in the backpack"))), JSON.stringify(slots()[0].lore));
  await clickSlot(slots()[0].slot);
  let s = snap();
  assert.equal(s.backpack.items["minecraft:stone"], 66, "only this slot's 64 came out");
  assert.equal(s.player.inventory.find((i) => i.id === "minecraft:stone").amount, 64);
  assert.deepEqual(slots().map((x) => x.stack), [64, 2], "66 left displays as 64 + 2");
  assert.ok(slots().every((x) => x.lore.some((l) => l.includes("66 in the backpack"))), JSON.stringify(slots()[0].lore));
  await clickSlot(slots()[0].slot);
  s = snap();
  assert.equal(s.backpack.items["minecraft:stone"], 2, "second full slot takes another 64");
  assert.deepEqual(slots().map((x) => x.stack), [2]);
  await clickSlot(slots()[0].slot);
  assert.equal(snap().backpack.items["minecraft:stone"], undefined, "remainder slot empties the key");
  assert.equal(chestItems().length, 0);
  assert.equal(chestAt(73).name, "1/1");
});

await step("C9: 64 boundaries - 65 -> [64,1], 64 -> [64], 128 -> [64,64] with no empty third slot", async () => {
  const stacks = async (n) => {
    await fresh();
    setCounts({ "minecraft:stone": n });
    await act({ type: "wear_backpack" });
    await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
    return chestItems().filter((s) => s.name === "Stone").map((s) => s.stack);
  };
  assert.deepEqual(await stacks(65), [64, 1]);
  assert.deepEqual(await stacks(64), [64]);
  assert.deepEqual(await stacks(128), [64, 64], "exact multiple of 64: no empty third slot");
  assert.equal(chestItems().length, 2);
  assert.deepEqual(await stacks(1), [1]);
});

await step("C10: metadata variants split into chunks independently", async () => {
  await fresh();
  const variantKey = `minecraft:diamond@${JSON.stringify({ l: ["+10 coolness"] })}`;
  setCounts({ "minecraft:diamond": 130, [variantKey]: 70 });
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "Ore" });
  const dias = chestItems().filter((s) => s.name === "Diamond");
  // count_desc: plain 130 first (64/64/2), then the lore variant 70 (64/6)
  assert.deepEqual(dias.map((s) => s.stack), [64, 64, 2, 64, 6]);
  assert.ok(dias.slice(0, 3).every((s) => s.lore.some((l) => l.includes("130 in the backpack"))), JSON.stringify(dias[0].lore));
  assert.ok(dias.slice(3).every((s) => s.lore.some((l) => l.includes("70 in the backpack"))), JSON.stringify(dias[3].lore));
  await clickSlot(dias[0].slot);
  const s = snap();
  assert.equal(s.backpack.items["minecraft:diamond"], 66, "plain diamonds lost one chunk");
  assert.equal(s.backpack.items[variantKey], 70, "lore variant untouched");
  // count high-low redraw: the 70 variant now sorts above the 66 plain stack
  assert.deepEqual(chestItems().filter((x) => x.name === "Diamond").map((x) => x.stack), [64, 6, 64, 2]);
});

await step("C11: every sort mode keeps the chunks of one item adjacent", async () => {
  await fresh();
  setCounts({ "minecraft:oak_log": 130, "minecraft:dirt": 130, "minecraft:stone": 65, "minecraft:diamond": 5 });
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  const grouped = (names, key) => {
    const idx = names.map((n, i) => (n === key ? i : -1)).filter((i) => i >= 0);
    return idx.length > 0 && idx[idx.length - 1] - idx[0] === idx.length - 1;
  };
  // count_desc: ties 130 broken by id (dirt then oak_log), then stone 65, diamond 5
  let names = chestNames();
  assert.equal(names.join(","), "Dirt,Dirt,Dirt,Oak Log,Oak Log,Oak Log,Stone,Stone,Diamond", names.join(","));
  assert.ok(grouped(names, "Dirt") && grouped(names, "Oak Log") && grouped(names, "Stone"));
  await click("Sort"); // count_asc: diamond 5, stone 65, then the 130s
  names = chestNames();
  assert.equal(names.join(","), "Diamond,Stone,Stone,Dirt,Dirt,Dirt,Oak Log,Oak Log,Oak Log", names.join(","));
  assert.ok(grouped(names, "Dirt") && grouped(names, "Oak Log") && grouped(names, "Stone"));
  await click("Sort"); // name A-Z: Diamond, Dirt x3, Oak Log x3, Stone x2
  names = chestNames();
  assert.equal(names.join(","), "Diamond,Dirt,Dirt,Dirt,Oak Log,Oak Log,Oak Log,Stone,Stone", names.join(","));
  assert.ok(grouped(names, "Dirt") && grouped(names, "Oak Log") && grouped(names, "Stone"));
  await click("Sort"); // name Z-A: Stone x2, Oak Log x3, Dirt x3, Diamond
  names = chestNames();
  assert.equal(names.join(","), "Stone,Stone,Oak Log,Oak Log,Oak Log,Dirt,Dirt,Dirt,Diamond", names.join(","));
  assert.ok(grouped(names, "Dirt") && grouped(names, "Oak Log") && grouped(names, "Stone"));
});

// ============================================================ D. settings gone + cog
await step("D1: All items has no cog: slot 69 is empty and clicking it just redraws the view", async () => {
  await open();
  assert.equal(chestAt(69).name, " ", "slot 69 is empty on All items");
  assert.equal(chestAt(69).icon, null, "no icon drawn in slot 69");
  assert.ok(!chestSlots().some((s) => s.name.includes("Settings")), "no Settings entry in the storage view");
  assert.equal(snap().backpack.view ?? "all", "all");
  await clickSlot(69);
  assert.ok(title().startsWith("Backpack - All items"), title());
  assert.equal(form().kind, "action");
  assert.equal(chestAt(60).name, "All items *");
  assert.equal(snap().errors.length, 0, JSON.stringify(snap().errors));
});

await step("D2: cog on a group view opens that group's rules grid, Back tab returns to the storage view", async () => {
  await formView("Trees");
  assert.equal(chestAt(69).name, "Rules - Trees");
  await clickSlot(69);
  assert.equal(title(), "Rules - Trees (1/4) - tap = remove");
  assert.equal(form().kind, "action", "rules grid is a native chest form");
  await clickSlot(60); // Back tab
  assert.ok(title().startsWith("Backpack - Trees"), title());
  assert.equal(chestAt(69).name, "Rules - Trees");
});

await step("D3: collector is always on: a stored collector=false is ignored", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = require_cfg();
  cfg.collector = false;
  setCfg(cfg);
  const r = await act({ type: "pickup", typeId: "minecraft:diamond", amount: 4 });
  assert.equal(r.cancel, true, "pickup is still collected");
  assert.equal(snap().backpack.items["minecraft:diamond"], 9);
});

await step("D4: auto-delete is always off: a stored deleteUnmatched=true never destroys", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = require_cfg();
  cfg.deleteUnmatched = true;
  setCfg(cfg);
  const junk = await act({ type: "pickup", typeId: "minecraft:poppy", amount: 2 });
  assert.equal(junk.cancel, false, "unmatched pickup passes to the player");
  assert.equal(snap().backpack.items["minecraft:poppy"], undefined, "nothing stored");
  assert.ok(!snap().messages.some((m) => m.text.includes("cap reached")), "no delete message");
  const good = await act({ type: "pickup", typeId: "minecraft:oak_log", amount: 5 });
  assert.equal(good.cancel, true);
  assert.equal(snap().backpack.items["minecraft:oak_log"], 205);
});

await step("D5: stored ignore list still passes ignored pickups and collects the rest", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = require_cfg();
  cfg.ignore = ["minecraft:poppy"];
  setCfg(cfg);
  const r = await act({ type: "pickup", typeId: "minecraft:poppy", amount: 2 });
  assert.equal(r.cancel, false, "ignored item passes through");
  assert.equal(snap().backpack.items["minecraft:poppy"], undefined);
  const d = await act({ type: "pickup", typeId: "minecraft:diamond", amount: 1 });
  assert.equal(d.cancel, true, "other pickups are still collected");
  assert.equal(snap().backpack.items["minecraft:diamond"], 6);
});

await step("D6: stored max caps are always in force and overflow stays with the player", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = require_cfg();
  cfg.max = { "minecraft:diamond": 5 };
  setCfg(cfg);
  const r = await act({ type: "pickup", typeId: "minecraft:diamond", amount: 10 });
  assert.equal(r.cancel, false, "over-cap pickup passes to the inventory (never deleted)");
  assert.equal(snap().backpack.items["minecraft:diamond"], 5, "cap keeps the stored 5");
  assert.ok(msgs().some((m) => m.includes("cap reached")), JSON.stringify(msgs().slice(-3)));
});

await step("D7: no settings toggles remain on any screen", async () => {
  await open();
  const forbidden = ["Collector", "Delete unmatched", "Max for", "Ignore held"];
  const hasForbidden = () =>
    buttonTexts().concat(chestSlots().map((s) => s.name)).some((t) => forbidden.some((f) => String(t).includes(f)));
  assert.equal(hasForbidden(), false, "storage view has no settings toggles");
  await formView("Trees");
  await clickSlot(69);
  assert.equal(title(), "Rules - Trees (1/4) - tap = remove");
  assert.equal(hasForbidden(), false, "rules grid has no settings toggles");
  assert.equal(hasForbidden(), false, "rules grid has no settings toggles");
  await clickSlot(61);
  assert.ok(title().startsWith("Add to Trees"), title());
  assert.equal(hasForbidden(), false, "picker has no settings toggles");
});

await step("D8: cancelling the rules screens closes everything", async () => {
  await formView("Ore");
  await clickSlot(69);
  assert.equal(title(), "Rules - Ore (1/2) - tap = remove");
  await act({ type: "form_cancel" });
  assert.equal(form(), null);
});

// ============================================================ E. groups
await step("E1: rules grid slot 63 is intentionally empty: clicking it just redraws the rules grid", async () => {
  await formView("Ore");
  assert.equal(chestAt(62).name, "Ore *");
  assert.equal(chestAt(69).name, "Rules - Ore");
  await clickSlot(69);
  assert.equal(title(), "Rules - Ore (1/2) - tap = remove");
  assert.equal(chestAt(63).icon, null, "slot 63 carries no icon (preset button removed)");
  assert.equal(plain(chestAt(63).name).trim(), "", "slot 63 carries no label");
  assert.equal(chestAt(63).lore.length, 0, "slot 63 carries no lore");
  await clickSlot(63);
  assert.equal(title(), "Rules - Ore (1/2) - tap = remove", "empty slot 63 only redraws the grid");
  assert.ok(!buttonTexts().some((t) => /preset/i.test(t)), JSON.stringify(buttonTexts()));
  assert.equal((snap().backpack.cfg ?? require_cfg()).groups[1].preset, "ore", "preset untouched");
});

await step("E1b: the base-rule picker (reachable only from an All items group) lists Ore once (no Gems/Ores)", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = JSON.parse(JSON.stringify(require_cfg()));
  cfg.groups.push({ name: "Everything", preset: "all" });
  setCfg(cfg);
  await act({ type: "scriptevent", id: "utils:bpform", message: "Everything" });
  await clickSlot(69);
  assert.equal(title(), "Rules - Everything");
  await click("Change base rule", true);
  assert.equal(title(), "Base rule - Everything");
  assert.deepEqual(buttonTexts(), ["Trees", "Ore", "Food", "Misc", "Build / Redstone", "Tools", "Blocks", "All items", "Back"]);
  assert.equal(buttonTexts().filter((x) => x === "Ore").length, 1, "Ore listed once");
  assert.ok(!buttonTexts().some((x) => /gems|ores/i.test(x)), JSON.stringify(buttonTexts()));
});

await step("E2: legacy Gems + Ores groups merge into one Ore group at the first legacy position", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  setCfg({
    collector: true,
    deleteUnmatched: false,
    ignore: [],
    max: {},
    groups: [
      { name: "Trees", preset: "wood", items: [] },
      { name: "Gems", preset: "gems", items: [] },
      { name: "Ores", preset: "ores", items: [] },
      { name: "Food", preset: "food", items: [] },
      { name: "Misc", preset: "misc", items: [] },
      { name: "Build", preset: "build", items: [] },
      { name: "Tools", preset: "tools", items: [] },
      { name: "Blocks", preset: "blocks", items: [] },
    ],
  });
  P().setDynamicProperty("ut_bp_rule_1", JSON.stringify({ a: ["minecraft:poppy"], r: [] }));
  P().setDynamicProperty("ut_bp_rule_2", JSON.stringify({ a: [], r: ["minecraft:diamond"] }));
  P().setDynamicProperty("ut_bp_rule_3", JSON.stringify({ a: ["minecraft:barrel"], r: [] }));
  await act({ type: "scriptevent", id: "utils:backpack" });
  assert.equal(snap().errors.length, 0, JSON.stringify(snap().errors));
  const raw = H_CFG();
  assert.deepEqual(raw.groups.map((g) => g.name), ["Trees", "Ore", "Food", "Misc", "Build", "Tools", "Blocks"]);
  assert.equal(raw.groups[1].preset, "ore");
  assert.deepEqual(raw.groups[1].items, [], "legacy items field dropped from merged group");
  assert.deepEqual(snap().backpack.rules[1].a, ["minecraft:poppy"], "Gems edits folded into Ore");
  assert.deepEqual(snap().backpack.rules[1].r, ["minecraft:diamond"], "Ores edits folded into Ore");
  assert.deepEqual(snap().backpack.rules[2].a, ["minecraft:barrel"], "later groups keep their rules after re-index");
  assert.equal(memberIds("Ore").includes("minecraft:diamond"), false, "legacy removal still excludes the item");
  assert.equal(memberIds("Ore").includes("minecraft:poppy"), true, "legacy addition still included");
  assert.ok(memberIds("Ore").includes("minecraft:iron_ingot"), "Ore collects ores too");
  const tabs = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => chestAt(60 + i).name.replace(" *", ""));
  assert.deepEqual(tabs, ["All items", "Trees", "Ore", "Food", "Misc", "Build", "Tools", "Blocks", " "]);
});

await step("E3: Tools preset collects armor and no armor item lands in Blocks", async () => {
  const armor = CATALOG.filter((id) => /(_helmet$|_chestplate$|_leggings$|_boots$|^minecraft:shield$|elytra)/.test(id));
  assert.ok(armor.length >= 20, "armor catalogue ids: " + armor.length);
  for (const id of armor) {
    assert.ok(matchPreset(id, "tools"), id + " should be collected by tools");
    assert.equal(matchPreset(id, "blocks"), false, id + " must not be in blocks");
  }
  for (const id of [
    "minecraft:diamond_helmet",
    "minecraft:iron_chestplate",
    "minecraft:diamond_leggings",
    "minecraft:diamond_boots",
    "minecraft:shield",
    "minecraft:elytra",
    "minecraft:turtle_helmet",
  ]) {
    assert.ok(matchPreset(id, "tools"), id);
  }
  await fresh();
  await act({ type: "wear_backpack" });
  const r = await act({ type: "pickup", typeId: "minecraft:diamond_helmet", amount: 1 });
  assert.equal(r.cancel, true, "armor is collected by the Tools group");
  assert.equal(snap().backpack.items["minecraft:diamond_helmet"], 1);
  await act({ type: "scriptevent", id: "utils:bpform", message: "Tools" });
  assert.ok(chestNames().includes("Diamond Helmet"), JSON.stringify(chestNames()));
});

await step("E4: Ore preset is the union of gems and ores; legacy preset names still resolve", async () => {
  for (const id of [
    "minecraft:diamond",
    "minecraft:redstone",
    "minecraft:iron_ore",
    "minecraft:iron_ingot",
    "minecraft:raw_iron",
    "minecraft:coal",
  ]) {
    assert.ok(matchPreset(id, "ore"), id + " in ore");
    assert.ok(matchPreset(id, "gems"), id + " legacy gems alias");
    assert.ok(matchPreset(id, "ores"), id + " legacy ores alias");
  }
  const oreCount = CATALOG.filter((id) => matchPreset(id, "ore")).length;
  assert.ok(oreCount > 44, "ore preset covers gems + ores: " + oreCount);
  await fresh();
  await act({ type: "wear_backpack" });
  setCfg({ collector: true, deleteUnmatched: false, ignore: [], max: {}, groups: [{ name: "Gems", preset: "gems", items: [] }] });
  const d = await act({ type: "pickup", typeId: "minecraft:diamond", amount: 1 });
  const o = await act({ type: "pickup", typeId: "minecraft:iron_ore", amount: 1 });
  assert.equal(d.cancel, true, "gem collected");
  assert.equal(o.cancel, true, "ore collected");
  const raw = H_CFG();
  assert.deepEqual({ name: raw.groups[0].name, preset: raw.groups[0].preset }, { name: "Ore", preset: "ore" });
  assert.ok(!raw.groups.some((g) => g.name === "Gems" || g.name === "Ores" || g.preset === "gems" || g.preset === "ores"));
  assert.equal(raw.groups.length, 7, "defaults restored around the merged Ore group");
  assert.equal(snap().errors.length, 0, JSON.stringify(snap().errors));
});

await step("E4b: default groups include Trees and tree starters land in it", async () => {
  assert.deepEqual(defaultConfig().groups.map((g) => g.name), ["Trees", "Ore", "Food", "Misc", "Build", "Tools", "Blocks"]);
  for (const id of [
    "minecraft:oak_sapling",
    "minecraft:spruce_sapling",
    "minecraft:birch_sapling",
    "minecraft:jungle_sapling",
    "minecraft:acacia_sapling",
    "minecraft:dark_oak_sapling",
    "minecraft:cherry_sapling",
    "minecraft:pale_oak_sapling",
    "minecraft:mangrove_propagule",
    "minecraft:azalea",
    "minecraft:flowering_azalea",
  ]) {
    assert.ok(CATALOG.includes(id), id + " is in the catalogue");
    assert.ok(matchPreset(id, "wood"), id + " is matched by the wood preset");
    assert.equal(groupOf(id, defaultConfig())?.name, "Trees", id + " lands in Trees, not an earlier group");
  }
  for (const id of ["minecraft:wheat_seeds", "minecraft:beetroot_seeds", "minecraft:melon_seeds", "minecraft:pumpkin_seeds"]) {
    assert.equal(matchPreset(id, "wood"), false, id + " is a crop seed, not a tree");
  }
});

await step("E4c: a legacy Wood group migrates to Trees and keeps its hand edits", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  setCfg({
    collector: true,
    deleteUnmatched: false,
    ignore: [],
    max: {},
    groups: [
      { name: "Wood", preset: "wood", items: [] },
      { name: "Ore", preset: "ore", items: [] },
      { name: "Food", preset: "food", items: [] },
      { name: "Misc", preset: "misc", items: [] },
      { name: "Build", preset: "build", items: [] },
      { name: "Tools", preset: "tools", items: [] },
      { name: "Blocks", preset: "blocks", items: [] },
    ],
  });
  P().setDynamicProperty("ut_bp_rule_0", JSON.stringify({ a: ["minecraft:poppy"], r: ["minecraft:barrel"] }));
  await act({ type: "scriptevent", id: "utils:backpack" });
  assert.equal(snap().errors.length, 0, JSON.stringify(snap().errors));
  const raw = H_CFG();
  assert.deepEqual(raw.groups.map((g) => g.name), ["Trees", "Ore", "Food", "Misc", "Build", "Tools", "Blocks"]);
  assert.equal(raw.groups[0].preset, "wood", "preset id stays wood for save compatibility");
  assert.deepEqual(snap().backpack.rules[0].a, ["minecraft:poppy"], "hand additions preserved");
  assert.deepEqual(snap().backpack.rules[0].r, ["minecraft:barrel"], "hand removals preserved");
  const tabs = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => chestAt(60 + i).name.replace(" *", ""));
  assert.deepEqual(tabs, ["All items", "Trees", "Ore", "Food", "Misc", "Build", "Tools", "Blocks", " "]);
  const r = await act({ type: "pickup", typeId: "minecraft:mangrove_propagule", amount: 1 });
  assert.equal(r.cancel, true, "mangrove propagule is collected by the migrated Trees group");
});

await step("E5: picker omits items the group already collects", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "Food" });
  await clickSlot(69);
  assert.equal(title(), "Rules - Food (1/3) - tap = remove");
  await clickSlot(61); // Add tab
  await clickSlot(71); // Search control
  await act({ type: "form_modal", values: ["bread"] });
  assert.equal(chestItems().length, 0, "Bread is already in Food, so the picker omits it");
  await clickSlot(71);
  await act({ type: "form_modal", values: ["poppy"] });
  assert.deepEqual(chestNames(), ["Poppy"]);
});

await step("E6: adding an item through the picker makes the pickup collect it", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "Food" });
  await clickSlot(69);
  await clickSlot(61);
  await clickSlot(71);
  await act({ type: "form_modal", values: ["poppy"] });
  await clickSlot(0);
  assert.ok(msgs().some((m) => m.includes("Added") && m.includes("Poppy") && m.includes("Food")), JSON.stringify(msgs().slice(-3)));
  assert.ok(memberIds("Food").includes("minecraft:poppy"));
  await act({ type: "form_cancel" });
  await act({ type: "clear_hand" });
  const r = await act({ type: "pickup", typeId: "minecraft:poppy", amount: 3 });
  assert.equal(r.cancel, true);
  assert.equal(snap().backpack.items["minecraft:poppy"], 3);
});

// ============================================================ F. pickup rules
await step("F1: matched pickup is stored and the item entity removed", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const drop = harness.previewWorld().entities.find((e) => e.kind === "item");
  await act({ type: "pickup", id: drop.id, typeId: "minecraft:redstone", amount: 3 });
  assert.equal(snap().backpack.items["minecraft:redstone"], 33);
  assert.equal(harness.previewWorld().entities.some((e) => e.id === drop.id), false);
});

await step("F2: not wearing the backpack -> backpack ignores the pickup", async () => {
  await fresh();
  await act({ type: "equip_hand", typeId: "minecraft:dirt", amount: 1 });
  await act({ type: "pickup", typeId: "minecraft:diamond", amount: 4 });
  assert.equal(snap().backpack.items["minecraft:diamond"], 5, "backpack untouched");
  const boxDiamond = snap().box.slots.filter((x) => x.id === "minecraft:diamond").reduce((n, x) => n + x.amount, 0);
  assert.equal(boxDiamond, 16, "the placed Storage Box takes it instead");
});

await step("F3: wearing another chestplate -> backpack ignores the pickup", async () => {
  await fresh();
  P().equipment.set(EquipmentSlot.Chest, new ItemStack("minecraft:netherite_chestplate", 1));
  await act({ type: "pickup", typeId: "minecraft:diamond", amount: 4 });
  assert.equal(snap().backpack.items["minecraft:diamond"], 5, "backpack untouched");
  const boxDiamond = snap().box.slots.filter((x) => x.id === "minecraft:diamond").reduce((n, x) => n + x.amount, 0);
  assert.equal(boxDiamond, 16, "the placed Storage Box takes it instead");
});

await step("F4: over-cap pickup is left in the inventory, never destroyed", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = require_cfg();
  cfg.max = { "minecraft:diamond": 5 };
  setCfg(cfg);
  const drop = harness.previewWorld().entities.find((e) => e.kind === "item");
  const r = await act({ type: "pickup", id: drop.id, typeId: "minecraft:diamond", amount: 10 });
  const s = snap();
  assert.equal(s.backpack.items["minecraft:diamond"], 5, "stored count unchanged (already at cap)");
  assert.equal(r.cancel, false, "pickup is not intercepted so the player keeps it");
  assert.ok(
    s.messages.some((m) => m.text.includes("Diamond") && m.text.includes("cap reached") && m.text.includes("inventory")),
    JSON.stringify(s.messages.slice(-3)),
  );
});

await step("F4b: partial room under the cap still passes the whole stack (no split, no loss)", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = require_cfg();
  cfg.max = { "minecraft:diamond": 8 };
  setCfg(cfg);
  const r = await act({ type: "pickup", typeId: "minecraft:diamond", amount: 10 });
  assert.equal(r.cancel, false);
  assert.equal(snap().backpack.items["minecraft:diamond"], 5, "no partial store");
  assert.ok(snap().messages.some((m) => m.text.includes("(cap \u00a7f8\u00a7e)")), JSON.stringify(snap().messages.slice(-3)));
});

await step("F4c: under the cap a pickup is stored normally", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = require_cfg();
  cfg.max = { "minecraft:diamond": 20 };
  setCfg(cfg);
  const r = await act({ type: "pickup", typeId: "minecraft:diamond", amount: 10 });
  assert.equal(r.cancel, true);
  assert.equal(snap().backpack.items["minecraft:diamond"], 15);
});

await step("F4d: delete unmatched is always off (stored opt-in ignored), no cap message", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = require_cfg();
  cfg.deleteUnmatched = true;
  setCfg(cfg);
  const r = await act({ type: "pickup", typeId: "minecraft:poppy", amount: 1 });
  assert.equal(r.cancel, false, "unmatched pickup is never destroyed");
  assert.equal(snap().backpack.items["minecraft:poppy"], undefined);
  assert.ok(!snap().messages.some((m) => m.text.includes("cap reached")));
});

await step("F8: storage over the byte budget refuses a new type instead of losing it", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  // fill three shards to just under the 30,000 char per-property limit, so the
  // player total is right at the 90,000 byte self-imposed budget
  for (let s = 0; s < 3; s++) {
    const shard = {};
    let i = 0;
    while (JSON.stringify(shard).length < 29990) shard[`minecraft:pad_${s}_${String(i++).padStart(4, "0")}`] = 1;
    P().setDynamicProperty(`ut_bp_items_${s}`, JSON.stringify(shard));
  }
  P().setDynamicProperty("ut_bp_items", undefined);
  const before = snap().backpack.storageBytes;
  const r = await act({ type: "pickup", typeId: "minecraft:emerald", amount: 1 });
  assert.equal(r.cancel, false, "pickup passes to the inventory");
  const s = snap();
  assert.equal(s.backpack.items["minecraft:emerald"], undefined, "not half-saved");
  assert.ok(s.backpack.storageBytes <= before + 40, `bytes ${before} -> ${s.backpack.storageBytes}`);
  assert.ok(s.messages.some((m) => m.text.includes("storage is full")), JSON.stringify(s.messages.slice(-3)));
  assert.equal(s.errors.length, 0, JSON.stringify(s.errors));
});

function require_cfg() {
  const raw = P().getDynamicProperty("ut_bp_cfg");
  if (raw) return JSON.parse(raw);
  // default config mirroring boxdata.defaultConfig()
  return {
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
  };
}

await step("F5: old delete-unmatched ON save passes ungrouped pickups and keeps grouped ones", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = JSON.parse(JSON.stringify(require_cfg()));
  cfg.deleteUnmatched = true;
  setCfg(cfg);
  const junk = await act({ type: "pickup", typeId: "minecraft:poppy", amount: 2 });
  assert.equal(junk.cancel, false, "never auto-deleted");
  assert.equal(snap().backpack.items["minecraft:poppy"], undefined);
  const good = await act({ type: "pickup", typeId: "minecraft:oak_log", amount: 10 });
  assert.equal(good.cancel, true);
  assert.equal(snap().backpack.items["minecraft:oak_log"], 210);
});

await step("F6: sequential pickups accumulate", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  for (const n of [1, 2, 3]) await act({ type: "pickup", typeId: "minecraft:magma_block", amount: n });
  assert.equal(snap().backpack.items["minecraft:magma_block"], 6 + 1 + 2 + 3);
});

await step("F7: pickup while a storage box is also placed -> backpack wins", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const before = snap().box.slots.reduce((n, s) => n + s.amount, 0);
  await act({ type: "pickup", typeId: "minecraft:oak_log", amount: 5 });
  const after = snap().box.slots.reduce((n, s) => n + s.amount, 0);
  assert.equal(after, before, "box untouched while the backpack is worn");
  assert.equal(snap().backpack.items["minecraft:oak_log"], 205);
});

// ============================================================ G. data resilience
await step("G1: corrupt ut_bp_items JSON does not break the menu", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  setCounts("{not json");
  await act({ type: "scriptevent", id: "utils:backpack" });
  assert.ok(title().startsWith("Backpack"), title());
  assert.ok(title().includes("(empty)"), "corrupt data renders as an empty backpack: " + title());
  assert.equal(snap().errors.length, 0, JSON.stringify(snap().errors));
});

await step("G2: corrupt ut_bp_cfg falls back to defaults", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  setCfg("garbage");
  await act({ type: "scriptevent", id: "utils:backpack" });
  assert.ok(title().startsWith("Backpack"), title());
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => chestAt(60 + i).name.replace(" *", "")),
    ["All items", "Trees", "Ore", "Food", "Misc", "Build", "Tools", "Blocks", " "],
  );
});

await step("G3: a legacy config without ignore/max arrays is normalised, not fatal", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  setCfg({
    collector: false,
    deleteUnmatched: true,
    groups: [{ name: "Mob drops", preset: "mobdrops", items: [] }],
  });
  const r = await act({ type: "pickup", typeId: "minecraft:diamond", amount: 1 });
  assert.equal(r.cancel, true, "collector is forced on even for a legacy save");
  assert.equal(snap().backpack.items["minecraft:diamond"], 6);
  await act({ type: "scriptevent", id: "utils:backpack" });
  assert.ok(title().startsWith("Backpack"), title());
  const side = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => chestAt(60 + i).name.replace(" *", ""));
  assert.ok(side.includes("Misc"), JSON.stringify(side));
  assert.ok(!side.includes("Mob drops"), JSON.stringify(side));
  assert.equal(snap().errors.length, 0, JSON.stringify(snap().errors));
});

await step("G4: legacy Mob drops group is migrated and all defaults restored", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  setCfg({ collector: true, deleteUnmatched: false, ignore: [], max: {}, groups: [{ name: "Mob drops", preset: "mobdrops", items: [] }] });
  await act({ type: "scriptevent", id: "utils:backpack" });
  const side = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => chestAt(60 + i).name.replace(" *", "")).sort();
  assert.deepEqual(side, [" ", "All items", "Blocks", "Build", "Food", "Misc", "Ore", "Tools", "Trees"]);
  assert.ok(!side.includes("Mob drops"));
});

await step("G5: zero / negative / non-numeric counts are ignored by the chest and summary", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  setCounts({ "minecraft:diamond": 0, "minecraft:dirt": -4, "minecraft:stone": "12", "minecraft:oak_log": 5 });
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  assert.deepEqual(chestNames().sort(), ["Oak Log", "Stone"]);
  assert.equal(snap().backpack.items["minecraft:dirt"], undefined);
  assert.equal(snap().backpack.items["minecraft:diamond"], undefined);
});

await step("G6: utils:bpinfo scriptevent logs without errors", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpinfo" });
  assert.equal(snap().errors.length, 0, JSON.stringify(snap().errors));
});

// ============================================================ H. item metadata
await step("H1: identical plain non-stackable items stack as one count", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  for (let i = 0; i < 3; i++) await act({ type: "pickup", typeId: "minecraft:diamond_sword", amount: 1 });
  assert.equal(snap().backpack.items["minecraft:diamond_sword"], 3, "one count for identical swords");
  await act({ type: "scriptevent", id: "utils:bpform", message: "Tools" });
  const sword = chestItems().find((s) => s.name === "Diamond Sword");
  assert.equal(sword.stack, 3);
  await click("Diamond Sword");
  const s = snap();
  assert.equal(s.backpack.items["minecraft:diamond_sword"], 2, "unstackable withdraw takes one");
  assert.equal(s.player.inventory.find((i) => i.id === "minecraft:diamond_sword").amount, 1);
});

await step("H2: enchanted items keep enchantments and do not merge with plain ones", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const ench = { sharpness: 5, unbreaking: 3 };
  await act({ type: "pickup", typeId: "minecraft:diamond_sword", amount: 1, meta: { enchants: ench } });
  await act({ type: "pickup", typeId: "minecraft:diamond_sword", amount: 1 });
  await act({ type: "pickup", typeId: "minecraft:diamond_sword", amount: 1, meta: { enchants: ench } });
  const keys = Object.keys(snap().backpack.items);
  const swordKeys = keys.filter((k) => k === "minecraft:diamond_sword" || k.startsWith("minecraft:diamond_sword@"));
  assert.equal(swordKeys.length, 2, "two distinct variants: " + JSON.stringify(swordKeys));
  assert.equal(snap().backpack.items["minecraft:diamond_sword"], 1, "plain sword separate");
  const special = swordKeys.find((k) => k.startsWith("minecraft:diamond_sword@"));
  assert.ok(special, "enchanted key carries metadata: " + JSON.stringify(keys));
  assert.equal(snap().backpack.items[special], 2, "identical enchanted swords stack");

  await act({ type: "scriptevent", id: "utils:bpform", message: "Tools" });
  const names = chestNames();
  assert.ok(names.includes("Diamond Sword [Sharpness 5, Unbreaking 3]"), JSON.stringify(names));
  assert.ok(names.includes("Diamond Sword"), JSON.stringify(names));
  await click("Diamond Sword [Sharpness 5, Unbreaking 3]");
  const s = snap();
  assert.equal(s.backpack.items[special], 1, "one enchanted sword left");
  const taken = s.player.inventory.find((i) => i.id === "minecraft:diamond_sword" && i.ench);
  assert.ok(taken, "withdrawn sword still enchanted: " + JSON.stringify(s.player.inventory));
  assert.deepEqual(taken.ench, { sharpness: 5, unbreaking: 3 });
});

await step("H3: renamed items keep their name", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "pickup", typeId: "minecraft:diamond", amount: 5, meta: { name: "Payday" } });
  assert.ok(snap().backpack.items["minecraft:diamond"] === 5, "seed diamonds still plain");
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  const names = chestNames();
  assert.ok(names.includes("Payday (Diamond)"), JSON.stringify(names));
  await click("Payday (Diamond)");
  const taken = snap().player.inventory.find((i) => i.name === "Payday");
  assert.ok(taken, "withdrawn stack keeps the name: " + JSON.stringify(snap().player.inventory));
  assert.equal(taken.amount, 5, "renamed stackables still withdraw as a stack");
});

await step("H4: damaged tools keep damage and stay separate from fresh ones", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "pickup", typeId: "minecraft:iron_pickaxe", amount: 1, meta: { damage: 100 } });
  await act({ type: "pickup", typeId: "minecraft:iron_pickaxe", amount: 1 });
  await act({ type: "pickup", typeId: "minecraft:iron_pickaxe", amount: 1, meta: { damage: 100 } });
  const keys = Object.keys(snap().backpack.items).filter((k) => k.startsWith("minecraft:iron_pickaxe"));
  assert.equal(keys.length, 2, JSON.stringify(keys));
  await act({ type: "scriptevent", id: "utils:bpform", message: "Tools" });
  const names = chestNames();
  assert.ok(names.includes("Iron Pickaxe (dmg 100)"), JSON.stringify(names));
  assert.ok(names.includes("Iron Pickaxe"), JSON.stringify(names));
  await click("Iron Pickaxe (dmg 100)");
  const taken = snap().player.inventory.find((i) => i.id === "minecraft:iron_pickaxe");
  assert.equal(taken.damage, 100, "damage restored on withdraw");
  assert.equal(taken.amount, 1);
});

await step("H5: lore is preserved across collect and withdraw", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "pickup", typeId: "minecraft:diamond", amount: 2, meta: { lore: ["+10 coolness", "shiny"] } });
  const keys = Object.keys(snap().backpack.items);
  const key = keys.find((k) => k.startsWith("minecraft:diamond@") && k.includes("coolness"));
  assert.ok(key, JSON.stringify(keys));
  await act({ type: "scriptevent", id: "utils:bpform", message: "Ore" });
  const diamonds = chestItems().filter((s) => s.name === "Diamond");
  assert.equal(diamonds.length, 2, "lore variant gets its own slot: " + JSON.stringify(chestNames()));
  await clickSlot(diamonds[1].slot);
  assert.equal(snap().backpack.items[key], undefined, "the lore variant was withdrawn");
  const got = snap().player.inventory.find((i) => i.id === "minecraft:diamond" && (i.lore?.length ?? 0) > 0);
  assert.ok(got, "withdrawn diamond keeps its lore: " + JSON.stringify(snap().player.inventory));
  assert.equal(snap().backpack.items["minecraft:diamond"], 5, "plain diamonds untouched");
});

// ============================================================ I. rules grid + picker
await step("I1: a group cog opens that group's rules grid with its own items", async () => {
  await formView("Food");
  assert.equal(chestAt(69).name, "Rules - Food");
  await clickSlot(69);
  assert.equal(title(), "Rules - Food (1/3) - tap = remove");
  const names = chestNames();
  assert.ok(names.includes("Bread"), JSON.stringify(names.slice(0, 6)));
  assert.ok(names.includes("Apple"), JSON.stringify(names.slice(0, 6)));
  assert.equal(chestAt(60).name, "Back");
});

await step("I2: rules grid is a 76 chest form: 60 slots (12 wide) + tabs + 5 controls", async () => {
  await formView("Trees");
  await clickSlot(69);
  assert.equal(title(), "Rules - Trees (1/4) - tap = remove");
  const f = form();
  assert.equal(f.kind, "action", "rules grid renders through the chest JSON-UI");
  assert.equal(f.buttons.length, CHEST_SLOTS + 36, "76 slots + the player's inventory buttons");
  assert.equal(chestItems().length, CHEST_PAGE, "60 rule slots on page 1");
  assert.equal(chestItems()[0].name, "Acacia Boat", JSON.stringify(chestNames().slice(0, 4)));
  assert.ok(chestItems()[0].lore.some((l) => l.includes("Tap to remove")), JSON.stringify(chestItems()[0].lore));
  assert.equal(chestAt(60).name, "Back");
  assert.equal(chestAt(61).name, "Add item");
  assert.equal(chestAt(62).name, "Search");
  assert.equal(chestAt(63).icon, null, "slot 63 is empty (no preset button)");
  assert.equal(plain(chestAt(63).name).trim(), "");
  assert.equal(chestAt(70).name, " ", "no prev on page 1");
  assert.equal(chestAt(71).name, "Search");
  assert.equal(chestAt(72).name, " ", "no restore when nothing is excluded");
  assert.equal(chestAt(73).name, "1/4", "page control");
  assert.equal(chestAt(74).name, ">>");
});

await step("I3: tapping a rule removes it from the group and stops collecting it", async () => {
  await formView("Trees");
  await clickSlot(69);
  await click("Barrel");
  assert.ok(msgs().some((m) => m.includes("Removed") && m.includes("Barrel")), JSON.stringify(msgs().slice(-3)));
  assert.deepEqual(snap().backpack.rules[0].r, ["minecraft:barrel"]);
  assert.equal(memberIds("Trees").includes("minecraft:barrel"), false);
  assert.equal(title(), "Rules - Trees (1/4) - tap = remove", "the grid redraws");
  assert.equal(chestItems().length, CHEST_PAGE, "the page stays full as rules shift up");
  assert.equal(chestNames().includes("Barrel"), false, "Barrel is gone from the rule grid");
  // the pickup rule follows: barrels now stay in the inventory
  await act({ type: "form_cancel" });
  await act({ type: "wear_backpack" });
  const r = await act({ type: "pickup", typeId: "minecraft:barrel", amount: 4 });
  assert.equal(r.cancel, false, "removed from the rule list -> not collected");
  assert.equal(snap().backpack.items["minecraft:barrel"], undefined, "nothing stored");
});

await step("I4: removing a rule covers every metadata variant of that type", async () => {
  await formView("Trees");
  await clickSlot(69);
  await click("Barrel");
  await act({ type: "form_cancel" });
  await act({ type: "wear_backpack" });
  const r = await act({ type: "pickup", typeId: "minecraft:barrel", amount: 2, meta: { name: "Special" } });
  assert.equal(r.cancel, false);
  assert.equal(snap().backpack.items["minecraft:barrel@{\"n\":\"Special\"}"], undefined);
});

await step("I5: removing a rule ejects stored stacks of that item to the inventory", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const p1 = await act({ type: "pickup", typeId: "minecraft:barrel", amount: 5 });
  assert.equal(p1.cancel, true);
  const p2 = await act({ type: "pickup", typeId: "minecraft:barrel", amount: 2, meta: { name: "Special" } });
  assert.equal(p2.cancel, true);
  assert.equal(snap().backpack.items["minecraft:barrel"], 5);
  await act({ type: "scriptevent", id: "utils:bpform", message: "Trees" });
  await clickSlot(69);
  await click("Barrel");
  const s = snap();
  assert.equal(s.backpack.items["minecraft:barrel"], undefined, "stored barrels ejected");
  assert.equal(s.backpack.items["minecraft:barrel@{\"n\":\"Special\"}"], undefined, "named variant ejected too");
  const invBarrel = s.player.inventory.filter((i) => i.id === "minecraft:barrel").reduce((n, i) => n + i.amount, 0);
  assert.equal(invBarrel, 7, "all 7 barrels went to the inventory: " + JSON.stringify(s.player.inventory));
  assert.ok(s.player.inventory.some((i) => i.name === "Special" && i.id === "minecraft:barrel"), "name kept");
  assert.ok(msgs().some((m) => m.includes("Ejected")), JSON.stringify(msgs().slice(-3)));
  assert.equal(s.errors.length, 0, JSON.stringify(s.errors));
});

await step("I6: rule removal drops the stack on the ground when the inventory is full", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const p1 = await act({ type: "pickup", typeId: "minecraft:barrel", amount: 5 });
  assert.equal(p1.cancel, true);
  const inv = P().inventory;
  for (let i = 0; i < inv.size; i++) {
    inv.setItem(i, new ItemStack(`minecraft:item_${"abcdefghij"[Math.floor(i / 10)]}${i % 10}`, 1));
  }
  await act({ type: "scriptevent", id: "utils:bpform", message: "Trees" });
  await clickSlot(69);
  await click("Barrel");
  const s = snap();
  assert.equal(s.backpack.items["minecraft:barrel"], undefined, "stored barrel ejected");
  assert.equal(s.player.inventory.some((i) => i.id === "minecraft:barrel"), false, "nothing fit in the full inventory");
  const drop = s.entities.find((e) => e.kind === "item" && e.item?.typeId === "minecraft:barrel");
  assert.ok(drop, "barrel dropped on the ground: " + JSON.stringify(s.entities.filter((e) => e.kind === "item")));
  assert.equal(drop.item.amount, 5);
  assert.deepEqual(drop.location, { x: 0.5, y: 100, z: 0.5 }, "dropped at the player location");
  assert.ok(msgs().some((m) => m.includes("Ejected")), JSON.stringify(msgs().slice(-3)));
  assert.equal(s.errors.length, 0, JSON.stringify(s.errors));
});

await step("I7: stored stacks stay when another group still collects the item", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "Ore" });
  await clickSlot(69);
  assert.equal(title(), "Rules - Ore (1/2) - tap = remove");
  await clickSlot(71);
  await act({ type: "form_modal", values: ["redstone"] });
  await click("Redstone");
  assert.deepEqual(snap().backpack.rules[1].r, ["minecraft:redstone"]);
  const s = snap();
  assert.equal(s.backpack.items["minecraft:redstone"], 30, "still collected by the Build group -> not ejected");
  assert.equal(s.player.inventory.some((i) => i.id === "minecraft:redstone"), false);
});

await step("I8: re-adding a removed preset item from the picker restores it instead of adding a custom id", async () => {
  await formView("Trees");
  await clickSlot(69);
  await click("Barrel");
  assert.deepEqual(snap().backpack.rules[0].r, ["minecraft:barrel"]);
  await clickSlot(61); // Add tab -> picker
  assert.ok(title().startsWith("Add to Trees"), title());
  await clickSlot(71); // picker search
  assert.equal(form().kind, "modal");
  await act({ type: "form_modal", values: ["barrel"] });
  assert.deepEqual(chestNames(), ["Barrel"], "removed preset item is offered again");
  await clickSlot(0);
  assert.deepEqual(snap().backpack.rules[0].r, [], "restored to the preset list");
  assert.deepEqual(snap().backpack.rules[0].a, [], "no redundant custom entry");
  assert.ok(memberIds("Trees").includes("minecraft:barrel"));
  await clickSlot(60); // Back tab -> rules grid, not the storage view
  assert.equal(title(), "Rules - Trees (1/4) - tap = remove");
});

await step("I9: picker paginates the whole catalogue 60 per page with Search and Clear", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "Food" });
  await clickSlot(69);
  assert.equal(title(), "Rules - Food (1/3) - tap = remove");
  await clickSlot(61); // Add tab
  assert.equal(title(), "Add to Food (1/26) - tap = add");
  assert.equal(form().kind, "action");
  assert.equal(chestItems().length, CHEST_PAGE, "60 catalogue items per page");
  assert.equal(chestAt(60).name, "Back");
  assert.equal(chestAt(70).name, " ");
  assert.equal(chestAt(73).name, "1/26");
  assert.equal(chestAt(74).name, ">>");
  await clickSlot(74);
  assert.equal(title(), "Add to Food (2/26) - tap = add");
  assert.equal(chestAt(73).name, "2/26");
  assert.equal(chestAt(70).name, "<<");
  await clickSlot(70);
  assert.equal(title(), "Add to Food (1/26) - tap = add");
  // Search filters the catalogue and Clear brings the full list back
  await clickSlot(71);
  assert.equal(form().kind, "modal");
  assert.ok(title().includes("Food"), title());
  await act({ type: "form_modal", values: ["poppy"] });
  assert.equal(title(), 'Add to Food - "poppy" (1/1) - tap = add');
  assert.deepEqual(chestNames(), ["Poppy"]);
  assert.equal(chestAt(71).name, "Search*");
  assert.equal(chestAt(72).name, "Clear");
  await clickSlot(72);
  assert.equal(title(), "Add to Food (1/26) - tap = add");
  assert.equal(chestAt(72).name, " ");
  assert.equal(chestAt(71).name, "Search");
});

await step("I10: tapping a picker slot adds the item to the group's rule list", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "Food" });
  await clickSlot(69);
  await clickSlot(61);
  await clickSlot(71);
  await act({ type: "form_modal", values: ["poppy"] });
  assert.deepEqual(chestNames(), ["Poppy"]);
  await clickSlot(0);
  assert.ok(msgs().some((m) => m.includes("Added") && m.includes("Poppy") && m.includes("Food")), JSON.stringify(msgs().slice(-3)));
  assert.deepEqual(snap().backpack.rules[2].a, ["minecraft:poppy"]);
  assert.ok(memberIds("Food").includes("minecraft:poppy"));
  assert.equal(chestItems().length, 0, "the new member is no longer offered by the picker");
  await clickSlot(60);
  assert.equal(title(), "Rules - Food (1/3) - tap = remove");
  // removing a custom-added item takes it back out of the custom list
  await clickSlot(71);
  await act({ type: "form_modal", values: ["poppy"] });
  assert.deepEqual(chestNames(), ["Poppy (added)"], "custom rule is listed in the grid");
  await click("Poppy");
  assert.deepEqual(snap().backpack.rules[2].a, [], "custom item removed from the delta list");
  assert.equal(memberIds("Food").includes("minecraft:poppy"), false);
  assert.ok(msgs().some((m) => m.includes("Removed") && m.includes("Poppy")), JSON.stringify(msgs().slice(-3)));
  await clickSlot(60);
  assert.ok(title().startsWith("Backpack - Food"), title());
});

await step("I11: rules grid pagination walks 182 Trees rules over 4 pages (60/60/60/2)", async () => {
  await formView("Trees");
  await clickSlot(69);
  assert.equal(title(), "Rules - Trees (1/4) - tap = remove");
  const p1 = chestNames();
  assert.equal(p1.length, 60);
  await clickSlot(74);
  assert.equal(title(), "Rules - Trees (2/4) - tap = remove");
  const p2 = chestNames();
  assert.equal(p2.length, 60);
  assert.notDeepEqual(p1.slice(0, 3), p2.slice(0, 3));
  await clickSlot(74);
  assert.equal(title(), "Rules - Trees (3/4) - tap = remove");
  assert.equal(chestItems().length, 60);
  await clickSlot(74);
  assert.equal(title(), "Rules - Trees (4/4) - tap = remove");
  assert.equal(chestItems().length, 2);
  assert.equal(chestAt(74).name, " ", "no next on the last page");
  await clickSlot(70);
  assert.equal(title(), "Rules - Trees (3/4) - tap = remove");
});

await step("I12: rules grid Search filters by name/id and marks Search*", async () => {
  await formView("Trees");
  await clickSlot(69);
  await clickSlot(71);
  assert.equal(form().kind, "modal");
  assert.ok(title().includes("rules"), title());
  await act({ type: "form_modal", values: ["oak"] });
  assert.equal(title(), 'Rules - Trees - "oak" (1/1) - tap = remove');
  assert.equal(chestAt(71).name, "Search*");
  assert.equal(chestAt(62).name, "Search*");
  assert.equal(chestItems().length, 42);
  assert.ok(chestNames().every((n) => n.toLowerCase().includes("oak")), JSON.stringify(chestNames().slice(0, 5)));
  // cancelling the modal keeps the previous query
  await clickSlot(71);
  await act({ type: "form_cancel" });
  assert.equal(title(), 'Rules - Trees - "oak" (1/1) - tap = remove');
  assert.equal(chestAt(71).name, "Search*");
  // an empty query restores the full list
  await clickSlot(71);
  await act({ type: "form_modal", values: [""] });
  assert.equal(title(), "Rules - Trees (1/4) - tap = remove");
  assert.equal(chestAt(71).name, "Search");
});

await step("I13: Restore removed brings back every excluded preset item and disappears", async () => {
  await formView("Trees");
  await clickSlot(69);
  await click("Barrel");
  await click("Acacia Boat");
  assert.equal(snap().backpack.rules[0].r.length, 2);
  assert.equal(chestAt(72).name, "Restore (2)");
  await click("Restore (2)");
  assert.deepEqual(snap().backpack.rules[0].r, []);
  assert.equal(memberIds("Trees").length, 182);
  assert.equal(title(), "Rules - Trees (1/4) - tap = remove");
  assert.equal(chestAt(72).name, " ", "restore disappears when nothing is excluded");
});

await step("I14: an All items group's Change base rule applies a preset immediately when there are no hand edits", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = JSON.parse(JSON.stringify(require_cfg()));
  cfg.groups.push({ name: "Everything", preset: "all" });
  setCfg(cfg);
  await act({ type: "scriptevent", id: "utils:bpform", message: "Everything" });
  await clickSlot(69);
  assert.equal(title(), "Rules - Everything");
  await click("Change base rule", true);
  assert.equal(title(), "Base rule - Everything");
  await click("Build / Redstone", true);
  const gi = snap().backpack.cfg.groups.length - 1;
  assert.equal(snap().backpack.cfg.groups[gi].preset, "build");
  assert.equal(title(), "Rules - Everything (1/1) - tap = remove");
  assert.equal(memberIds("Everything").length, 35);
  assert.ok(msgs().some((m) => m.includes("now collects")), JSON.stringify(msgs().slice(-3)));
});

await step("I15: no preset picker opens from a group's rules grid (slot 63 is dead) and edits survive tapping it", async () => {
  await formView("Trees");
  await clickSlot(69);
  await click("Barrel"); // one removal on record
  await clickSlot(61); // picker
  await clickSlot(71); // search
  await act({ type: "form_modal", values: ["poppy"] });
  await clickSlot(0); // add poppy
  await clickSlot(60); // back to the rules grid
  assert.equal(title(), "Rules - Trees (1/4) - tap = remove");
  await clickSlot(63); // dead preset slot
  assert.equal(title(), "Rules - Trees (1/4) - tap = remove", "still the rules grid, no preset picker");
  assert.ok(!String(title()).startsWith("Base rule"), title());
  const s = snap();
  assert.equal((s.backpack.cfg ?? require_cfg()).groups[0].preset, "wood", "preset unchanged");
  assert.deepEqual(s.backpack.rules[0].r, ["minecraft:barrel"], "removal kept");
  assert.deepEqual(s.backpack.rules[0].a, ["minecraft:poppy"], "added item kept");
  assert.equal(s.errors.length, 0, JSON.stringify(s.errors));
});

await step("I16: an 'All items' group collects anything and explains it has no list", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = JSON.parse(JSON.stringify(require_cfg()));
  cfg.groups.push({ name: "Everything", preset: "all" });
  setCfg(cfg);
  await act({ type: "scriptevent", id: "utils:bpform", message: "Everything" });
  assert.ok(title().startsWith("Backpack - Everything"), title());
  await clickSlot(69); // cog on an all-items group view
  assert.equal(title(), "Rules - Everything");
  assert.ok(/every item/i.test(form().body), form().body);
  assert.deepEqual(buttonTexts(), ["Change base rule", "Back"]);
  await click("Back", true);
  assert.ok(title().startsWith("Backpack - Everything"), title());
  await act({ type: "form_cancel" });
  await act({ type: "wear_backpack" });
  const r = await act({ type: "pickup", typeId: "minecraft:poppy", amount: 2 });
  assert.equal(r.cancel, true, "an All items group collects unmatched items");
  assert.equal(snap().backpack.items["minecraft:poppy"], 2);
});

await step("I17: a 270-rule group is 5 pages and refuses a 271st rule", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = JSON.parse(JSON.stringify(require_cfg()));
  cfg.groups.push({ name: "Big", preset: "custom" });
  setCfg(cfg);
  const ids = CATALOG.slice(0, 270);
  P().setDynamicProperty("ut_bp_rule_7", JSON.stringify({ a: ids, r: [] }));
  await act({ type: "scriptevent", id: "utils:bpform", message: "Big" });
  await clickSlot(69);
  assert.equal(title(), "Rules - Big (1/5) - tap = remove");
  assert.equal(chestItems().length, 60);
  await clickSlot(74);
  await clickSlot(74);
  await clickSlot(74);
  await clickSlot(74);
  assert.equal(title(), "Rules - Big (5/5) - tap = remove");
  assert.equal(chestItems().length, 30, "270 = 4 x 60 + 30");
  await clickSlot(61); // picker
  assert.equal(form().kind, "action");
  await clickSlot(0);
  assert.ok(msgs().some((m) => m.includes("is full")), JSON.stringify(msgs().slice(-3)));
  assert.equal(memberIds("Big").length, 270);
});

await step("I18: legacy group.items field migrates into the delta store", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = JSON.parse(JSON.stringify(require_cfg()));
  cfg.groups[0].items = ["minecraft:poppy"];
  setCfg(cfg);
  await act({ type: "scriptevent", id: "utils:bpform", message: "Trees" });
  assert.equal(chestAt(69).name, "Rules - Trees");
  await clickSlot(69);
  assert.equal(title(), "Rules - Trees (1/4) - tap = remove");
  await clickSlot(71);
  await act({ type: "form_modal", values: ["poppy"] });
  assert.ok(memberIds("Trees").includes("minecraft:poppy"), "legacy items field migrated to the delta store");
  assert.equal(snap().backpack.cfg.groups[0].items, undefined, "items field dropped from the config");
  assert.deepEqual(snap().backpack.rules[0].a, ["minecraft:poppy"]);
  assert.equal(snap().errors.length, 0, JSON.stringify(snap().errors));
});

await step("I19: the dead preset slot never replaces the preset or ejects stored stacks", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "Trees" });
  await clickSlot(69);
  assert.equal(title(), "Rules - Trees (1/4) - tap = remove");
  for (let i = 0; i < 3; i++) await clickSlot(63);
  assert.equal(title(), "Rules - Trees (1/4) - tap = remove", "grid just redraws");
  const s = snap();
  assert.equal(require_cfg().groups[0].preset, "wood", "preset still wood");
  assert.equal(s.backpack.items["minecraft:oak_log"], 200, "oak logs stay stored");
  assert.equal(s.backpack.items["minecraft:diamond"], 5, "diamonds stay stored");
  assert.ok(!msgs().some((m) => m.includes("Ejected")), JSON.stringify(msgs().slice(-3)));
});

// ============================================================ J. search
// seed a scenario and open the chest view of a group ("All items" or a group)
async function searchOpen(counts, group = "All items") {
  await fresh();
  setCounts(counts);
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: group });
}
const SEED = { "minecraft:oak_log": 5, "minecraft:oak_planks": 20, "minecraft:diamond": 2, "minecraft:iron_pickaxe": 1, "minecraft:apple": 3 };

await step("J1: searching filters the chest slots and shows the match count", async () => {
  await searchOpen(SEED);
  assert.equal(chestItems().length, 5);
  await click("Search");
  assert.equal(form().kind, "modal");
  assert.equal(title(), "Search backpack");
  await act({ type: "form_modal", values: ["dia"] });
  assert.equal(form().kind, "action");
  assert.deepEqual(chestNames(), ["Diamond"]);
  assert.ok(title().includes('"dia"'), "title shows the active query: " + title());
  assert.ok(chestControl("Search*"), "search control marks the active query");
});

await step("J2: search is case-insensitive, matches ids, and an empty query restores the full list", async () => {
  await searchOpen(SEED);
  await click("Search");
  await act({ type: "form_modal", values: ["DIAMOND"] });
  assert.deepEqual(chestNames(), ["Diamond"]);
  await click("Search*");
  await act({ type: "form_modal", values: ["iron_pickaxe"] });
  assert.deepEqual(chestNames(), ["Iron Pickaxe"], "underscored id matches the pretty name");
  await click("Search*");
  await act({ type: "form_modal", values: [""] });
  assert.equal(chestItems().length, 5);
  assert.ok(chestControl("Search"), "back to the plain Search label");
});

await step("J3: search works inside a group and combines with the group filter", async () => {
  await searchOpen(SEED, "Trees");
  await click("Search");
  await act({ type: "form_modal", values: ["oak"] });
  assert.ok(title().startsWith("Backpack - Trees"), title());
  assert.deepEqual(chestNames().sort(), ["Oak Log", "Oak Planks"]);
  await click("Search*");
  await act({ type: "form_modal", values: ["diamond"] });
  assert.equal(chestItems().length, 0, "diamond is not in the Trees group");
  assert.ok(title().includes("0") === false, "no bogus counts in the title");
  assert.equal(title(), 'Backpack - Trees - "diamond" (empty)');
});

await step("J4: a query in one view does not leak into another group and clearing happens on leaving", async () => {
  await searchOpen(SEED);
  await click("Search");
  await act({ type: "form_modal", values: ["diamond"] });
  assert.deepEqual(chestNames(), ["Diamond"]);
  await click("Search*");
  await act({ type: "form_modal", values: [""] });
  assert.equal(chestItems().length, 5, "empty query shows everything");
  await click("Search");
  await act({ type: "form_modal", values: ["oak"] });
  assert.deepEqual(chestNames().sort(), ["Oak Log", "Oak Planks"]);
  await click("Trees");
  assert.ok(chestControl("Search"), "query cleared when picking a group");
  assert.deepEqual(chestNames().sort(), ["Oak Log", "Oak Planks"]);
  await click("All items");
  assert.ok(chestControl("Search"));
  assert.equal(chestItems().length, 5, "query cleared when leaving the view");
});

await step("J5: cancelling the search box keeps the previous query and results", async () => {
  await searchOpen(SEED);
  await click("Search");
  await act({ type: "form_modal", values: ["oak"] });
  await click("Search*");
  await act({ type: "form_cancel" });
  assert.deepEqual(chestNames().sort(), ["Oak Log", "Oak Planks"]);
  assert.ok(chestControl("Search*"), JSON.stringify(chestSlots().map((s) => s.name)));
});

await step("J6: withdrawing from search results keeps the filter and re-counts matches", async () => {
  await searchOpen(SEED);
  await click("Search");
  await act({ type: "form_modal", values: ["oak"] });
  await click("Oak Planks");
  assert.equal(snap().backpack.items["minecraft:oak_planks"], undefined, "all 20 withdrawn");
  assert.deepEqual(chestNames(), ["Oak Log"]);
  assert.ok(title().includes('"oak"'), JSON.stringify(title()));
});

await step("J7: searching from a group keeps the group filter and reports no errors", async () => {
  await searchOpen(SEED, "Trees");
  await click("Search");
  await act({ type: "form_modal", values: ["oak"] });
  assert.deepEqual(chestNames().sort(), ["Oak Log", "Oak Planks"]);
  assert.equal(snap().errors.length, 0, JSON.stringify(snap().errors));
});

// ============================================================ K. opening it
await step("K1: crouch + jump opens the backpack menu (console friendly trigger)", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "sneak", on: true });
  await act({ type: "button", button: "Jump" });
  assert.ok(title().startsWith("Backpack"), "menu opens from a sneaking jump press");
});

await step("K2: jump without sneaking, or without wearing the pack, does nothing", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "sneak", on: false });
  await act({ type: "button", button: "Jump" });
  assert.equal(form(), null, "not sneaking -> no menu");
  await fresh();
  await act({ type: "sneak", on: true });
  await act({ type: "button", button: "Jump" });
  assert.equal(form(), null, "not wearing the pack -> no menu");
});

await step("K3: button releases and non-jump buttons do not open it", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "sneak", on: true });
  await act({ type: "button", button: "Jump", state: "Released" });
  await act({ type: "button", button: "Sneak", state: "Pressed" });
  assert.equal(form(), null, "only a Jump press opens the menu");
});

await step("K4: sneak + interact with an entity opens it too", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "clear_hand" });
  const mob = harness.__state.entities.find((e) => e.typeId === "utils:jellyfish");
  assert.ok(mob, "seed world should contain a mob: " + JSON.stringify(harness.__state.entities.map((e) => e.typeId)));
  await act({ type: "interact_entity", id: mob.id, sneak: true });
  assert.ok(title().startsWith("Backpack"), "menu opens from a sneaking entity interact");
});

await step("K5: sneak + interact on a block with an empty hand still opens it", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "clear_hand" });
  await act({ type: "interact_block", x: 0, y: 99, z: 1, sneak: true });
  assert.ok(title().startsWith("Backpack"), title());
});

await step("K6: holding an item, sneak + interact does not open the menu", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "equip_hand", typeId: "minecraft:dirt", amount: 1 });
  await act({ type: "interact_block", x: 0, y: 99, z: 1, sneak: true });
  assert.equal(form(), null, "a held item keeps the tap for the item/block");
});

// ============================================================ summary
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} backpack e2e tests passed`);
if (failed.length) {
  console.log("\nFailures:");
  for (const f of failed) console.log(` - ${f.name}: ${f.error.message.split("\n")[0]}`);
  process.exit(1);
}
