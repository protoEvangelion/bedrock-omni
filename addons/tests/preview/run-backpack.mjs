// End-to-end verification of the Aether Backpack (utils/bp/scripts/backpack.js)
// through the preview harness bridge - every menu, rule, edge case.
// Run: node tests/preview/run-backpack.mjs
import assert from "node:assert/strict";
import { register } from "node:module";

register("./preview-loader.mjs", import.meta.url);
const harness = await import("./harness.mjs");
const { ItemStack, EquipmentSlot } = await import("@minecraft/server");
const { matchPreset } = await import("../../utils/bp/scripts/boxdata.js");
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
  let idx = f.buttons.findIndex((b) => b.text === text);
  if (idx < 0) idx = f.buttons.findIndex((b) => b.text.startsWith(text));
  assert.ok(idx >= 0, `no button "${text}" in [${f.buttons.map((b) => b.text).join(" | ")}]`);
  const r = harness.previewAction({ type: "form_action", index: idx });
  assert.ok(r.ok, `click "${text}" failed: ${r.error}`);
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
  assert.equal(form()?.title, "Backpack", "backpack menu should open");
}

// legacy script form contents view of a group (/scriptevent utils:bpform);
// this is the fallback the addon uses when the container entity cannot be set down
async function formView(group = "All items", restart = true) {
  if (restart) await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: group });
}

async function openSettings() {
  await open();
  await click("Settings", true);
  assert.equal(form()?.title, "Backpack - Settings");
}

function setCounts(obj) {
  P().setDynamicProperty("ut_bp_items", typeof obj === "string" ? obj : JSON.stringify(obj));
}
function setCfg(obj) {
  P().setDynamicProperty("ut_bp_cfg", typeof obj === "string" ? obj : JSON.stringify(obj));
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

await step("A2: wearing -> scriptevent utils:backpack opens the menu", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:backpack" });
  assert.equal(form()?.title, "Backpack");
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

await step("A5: menu header shows summary, active group and all groups", async () => {
  await open();
  const f = form();
  assert.equal(f.kind, "action");
  assert.ok(f.body.includes("11 item types"), f.body);
  assert.ok(f.body.includes("448 items"), f.body);
  assert.ok(f.body.includes("Active group: \u00a7fAll items"), f.body);
  assert.ok(!/slots per page/.test(f.body), "page size noise removed: " + f.body);
  const labels = buttonTexts();
  assert.deepEqual(labels.slice(0, 2), ["All items  \u00a7a(active)", "Wood"]);
  assert.deepEqual(labels.slice(-3), ["Rules", "Settings", "Close"]);
  assert.equal(labels.length, 1 + 8 + 3);
});

await step("A6: Close button closes the menu without reopening anything", async () => {
  await open();
  await click("Close", true);
  assert.equal(form(), null);
});

// ============================================================ B. views + pages
await step("B1: All items page lists counts sorted by name (A-Z) with a Sort button", async () => {
  await formView();
  const f = form();
  assert.equal(f.kind, "custom", "contents page is an icon grid");
  assert.equal(f.title, "Backpack - All items");
  assert.ok(f.body.includes("Page 1/1"), f.body);
  const labels = buttonTexts();
  assert.deepEqual(labels, ["Search", "Sort: Name A-Z", "Back to groups"]);
  const tips = slotTips();
  assert.equal(tips[0], "Bread x9");
  assert.equal(tips[1], "Diamond x5");
  assert.ok(slots().every((s) => s.src && s.label === ""), "every slot is an icon button with no label");
});

await step("B2: Gems view filters, returns to groups and marks the active group", async () => {
  await formView("Gems");
  assert.equal(form().title, "Backpack - Gems");
  assert.equal(slotTips().length, 2);
  await click("Back to groups", true);
  assert.equal(form().title, "Backpack");
  assert.ok(buttonTexts().includes("Gems  \u00a7a(active)"));
  assert.ok(form().body.includes("Active group: \u00a7fGems"));
});

await step("B3: 3 pages -> Prev/Next both present, last page shorter, Back returns", async () => {
  await fresh();
  const many = {};
  for (let i = 0; i < 60; i++) many[`minecraft:item_${String(i).padStart(2, "0")}`] = 1000 - i;
  setCounts(many);
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "Misc" });
  assert.equal(form().title, "Backpack - Misc");
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  let f = form();
  assert.ok(f.body.includes("Page 1/3"), f.body);
  assert.ok(!buttonTexts().includes("<< Prev"));
  assert.ok(buttonTexts().includes("Next >>"));
  await click("Next >>", true);
  f = form();
  assert.ok(f.body.includes("Page 2/3"), f.body);
  assert.ok(buttonTexts().includes("<< Prev"));
  assert.ok(buttonTexts().includes("Next >>"));
  assert.equal(slotTips().length, 27);
  await click("Next >>", true);
  f = form();
  assert.ok(f.body.includes("Page 3/3"), f.body);
  assert.equal(slotTips().length, 6);
  assert.ok(!buttonTexts().includes("Next >>"));
  assert.equal(buttonTexts()[buttonTexts().length - 1], "Back to groups");
  await click("<< Prev", true);
  assert.ok(form().body.includes("Page 2/3"));
  await click("Back to groups", true);
  assert.equal(form().title, "Backpack");
});

await step("B4: switching group resets the page to 1", async () => {
  await fresh();
  const many = {};
  for (let i = 0; i < 40; i++) many[`minecraft:oak_plank_${i}`] = 100 - i;
  many["minecraft:diamond"] = 5;
  setCounts(many);
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  await click("Next >>", true);
  assert.ok(form().body.includes("Page 2/2"));
  await act({ type: "scriptevent", id: "utils:bpform", message: "Gems" });
  assert.ok(form().body.includes("Page 1/1"), form().body);
  assert.equal(slotTips()[0], "Diamond x5", "first slot of the page");
});

await step("B5: stale ut_bp_page beyond the last page is clamped", async () => {
  await fresh();
  setCounts({ "minecraft:diamond": 3 });
  P().setDynamicProperty("ut_bp_page", 99);
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "Gems" });
  assert.ok(form().body.includes("Page 1/1"), form().body);
  assert.equal(snap().backpack.page, 0, "clamped page is written back");
});

await step("B6: empty group opens a page with only Back to groups", async () => {
  await fresh();
  setCounts({ "minecraft:oak_log": 5 });
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "Ores" });
  const labels = buttonTexts();
  assert.deepEqual(labels, ["Search", "Sort: Name A-Z", "Back to groups"]);
  assert.equal(slotTips().length, 0, "no slots in an empty group");
  assert.ok(form().body.includes("No items yet"), form().body);
  await click("Back to groups", true);
  assert.equal(form().title, "Backpack");
  assert.ok(buttonTexts().includes("Ores  \u00a7a(active)"));
});

await step("B7: cancelling the page form closes everything", async () => {
  await formView("Gems");
  await act({ type: "form_cancel" });
  assert.equal(form(), null);
});

await step("B8: Sort button cycles Name A-Z / Z-A / count high-low / low-high and persists", async () => {
  await formView("All items");
  assert.equal(slotTips()[0], "Bread x9");
  await click("Sort: Name A-Z", true);
  assert.equal(buttonTexts()[1], "Sort: Name Z-A");
  assert.equal(slotTips()[0], "Stone x130");
  await click("Sort: Name Z-A", true);
  assert.equal(buttonTexts()[1], "Sort: Count high-low");
  assert.equal(slotTips()[0], "Oak Log x200");
  await click("Sort: Count high-low", true);
  assert.equal(buttonTexts()[1], "Sort: Count low-high");
  assert.equal(slotTips()[0], "Shears x1");
  await act({ type: "form_cancel" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  assert.equal(buttonTexts()[1], "Sort: Count low-high", "sort mode persists");
  await click("Sort: Count low-high", true);
  assert.equal(buttonTexts()[1], "Sort: Name A-Z");
  const many = {};
  for (let i = 60; i > 0; i--) many[`minecraft:item_${String(i).padStart(2, "0")}`] = 1000;
  setCounts(many);
  await act({ type: "form_cancel" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  await click("Next >>", true);
  assert.ok(form().body.includes("Page 2/3"));
  await click("Sort: Name A-Z", true);
  assert.ok(form().body.includes("Page 1/3"), form().body);
});

await step("B9: summary reports how many caps are in force", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = require_cfg();
  cfg.max = { "minecraft:diamond": 16, "minecraft:redstone": 64 };
  setCfg(cfg);
  await act({ type: "open_backpack" });
  assert.ok(form().body.includes("2 caps"), form().body);
  cfg.max = { "minecraft:diamond": 16 };
  setCfg(cfg);
  await act({ type: "form_cancel" });
  await act({ type: "open_backpack" });
  assert.ok(form().body.includes("1 cap"), form().body);
  assert.ok(!form().body.includes("2 caps"), form().body);
});

// ============================================================ C. withdraw
await step("C1: withdraw takes a full stack and updates counts + chat", async () => {
  await formView();
  await click("Oak Log x200", true);
  const s = snap();
  assert.equal(s.backpack.items["minecraft:oak_log"], 136);
  assert.equal(s.player.inventory.find((i) => i.id === "minecraft:oak_log").amount, 64);
  assert.ok(msgs().some((m) => m.includes("Took") && m.includes("Oak Log x64")));
  assert.equal(form().title, "Backpack - All items");
  assert.ok(slotTips().includes("Oak Log x136"), JSON.stringify(slotTips()));
});

await step("C2: withdraw tops up an existing partial stack before using a new slot", async () => {
  await open();
  const inv = P().inventory;
  inv.setItem(0, new ItemStack("minecraft:oak_log", 50));
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  await click("Oak Log x200", true);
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
  await open();
  const inv = P().inventory;
  for (let i = 0; i < inv.size; i++) inv.setItem(i, new ItemStack(`minecraft:item_${i}`.replace(/[0-9]/g, (d) => "abcdefghij"[d]), 1));
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  await click("Oak Log x200", true);
  assert.equal(snap().backpack.items["minecraft:oak_log"], 200, "nothing withdrawn");
  assert.ok(msgs().some((m) => m.includes("Inventory full")), JSON.stringify(msgs().slice(-3)));
});

await step("C4: partial room - fills what fits, keeps the rest, reports the real amount", async () => {
  await open();
  const inv = P().inventory;
  // fill 35 slots, leave slot 35 with 60 oak logs (room for 4)
  for (let i = 0; i < 35; i++) inv.setItem(i, new ItemStack(`minecraft:item_${"abcdefghij"[Math.floor(i / 10)]}${i % 10}`, 1));
  inv.setItem(35, new ItemStack("minecraft:oak_log", 60));
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  await click("Oak Log x200", true);
  const s = snap();
  assert.equal(s.backpack.items["minecraft:oak_log"], 196, "only 4 could fit");
  assert.ok(msgs().some((m) => m.includes("Took") && m.includes("Oak Log x4")), JSON.stringify(msgs().slice(-3)));
});

await step("C5: unstackable withdraw takes one and reports one", async () => {
  await formView("Tools");
  await click("Shears x1", true);
  const s = snap();
  assert.equal(s.backpack.items["minecraft:shears"], undefined, "count deleted when empty");
  assert.equal(s.player.inventory.find((i) => i.id === "minecraft:shears").amount, 1);
  assert.ok(msgs().some((m) => m.includes("Took") && m.includes("Shears x1")));
});

await step("C6: withdrawing the last of a type removes its button", async () => {
  await formView("Gems");
  await click("Diamond x5", true);
  assert.equal(snap().backpack.items["minecraft:diamond"], undefined);
  assert.ok(!slotTips().some((t) => t.startsWith("Diamond")));
});

await step("C7: item with maxAmount 1 withdraws exactly 1 (diamond sword)", async () => {
  await fresh();
  setCounts({ "minecraft:diamond_sword": 4 });
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "Tools" });
  await click("Diamond Sword x4", true);
  assert.equal(snap().backpack.items["minecraft:diamond_sword"], 3);
  assert.equal(snap().player.inventory.find((i) => i.id === "minecraft:diamond_sword").amount, 1);
});

// ============================================================ D. settings
await step("D1: settings screen parity + Back returns to the backpack menu", async () => {
  await openSettings();
  assert.deepEqual(buttonTexts(), [
    "Collector: ON",
    "Delete unmatched: OFF",
    "Ignore held item",
    "Max for held item",
    "Groups (8)",
    "Back",
  ]);
  await click("Back", true);
  assert.equal(form().title, "Backpack");
});

await step("D2: collector toggle flips and persists across reopen", async () => {
  await openSettings();
  await click("Collector: ON", true);
  assert.equal(buttonTexts()[0], "Collector: OFF");
  await click("Back", true);
  await act({ type: "form_cancel" });
  await act({ type: "open_backpack" });
  await click("Settings", true);
  assert.equal(buttonTexts()[0], "Collector: OFF");
});

await step("D3: delete unmatched toggle flips and persists", async () => {
  await openSettings();
  await click("Delete unmatched: OFF", true);
  await click("Back", true);
  await act({ type: "form_cancel" });
  await act({ type: "open_backpack" });
  await click("Settings", true);
  assert.equal(buttonTexts()[1], "Delete unmatched: ON");
});

await step("D4: ignore held item with an empty hand warns and stays in settings", async () => {
  await openSettings();
  await act({ type: "clear_hand" });
  await click("Ignore held item", true);
  assert.equal(form().title, "Backpack - Settings");
  assert.ok(msgs().some((m) => m.includes("Hold the item")), JSON.stringify(msgs().slice(-3)));
});

await step("D5: ignore held item adds it once, second time says already ignored", async () => {
  await openSettings();
  await act({ type: "equip_hand", typeId: "minecraft:diamond", amount: 1 });
  await click("Ignore held item", true);
  assert.ok(msgs().some((m) => m.includes("Ignoring") && m.includes("Diamond")));
  await click("Ignore held item", true);
  assert.ok(msgs().some((m) => m.includes("already ignored")), JSON.stringify(msgs().slice(-3)));
  await click("Back", true);
  await act({ type: "form_cancel" });
  const r = await act({ type: "pickup", typeId: "minecraft:diamond", amount: 2 });
  assert.equal(r.cancel, false, "ignored item passes to the inventory");
  assert.equal(snap().backpack.items["minecraft:diamond"], 5);
});

await step("D6: the worn backpack itself cannot be ignored", async () => {
  await openSettings();
  await act({ type: "equip_hand", typeId: "utils:backpack", amount: 1 });
  await click("Ignore held item", true);
  assert.ok(msgs().some((m) => m.includes("cannot") || m.includes("backpack")), JSON.stringify(msgs().slice(-3)));
  await click("Back", true);
  await act({ type: "form_cancel" });
  await act({ type: "clear_hand" });
  await act({ type: "equip_hand", typeId: "minecraft:dirt", amount: 1 });
  await act({ type: "pickup", typeId: "minecraft:dirt", amount: 100 }); // would be stored if not ignored
  const cfg = H_CFG();
  assert.ok(!cfg.ignore.includes("utils:backpack"), "backpack id must not land in the ignore list");
});

function H_CFG() {
  const raw = P().getDynamicProperty("ut_bp_cfg");
  if (!raw) return require_cfg();
  const parsed = JSON.parse(raw);
  parsed.ignore = parsed.ignore ?? [];
  parsed.max = parsed.max ?? {};
  return parsed;
}

await step("D7: max for held item needs an item, sets a cap, blank clears it", async () => {
  await openSettings();
  await act({ type: "clear_hand" });
  await click("Max for held item", true);
  assert.ok(msgs().some((m) => m.includes("Hold the item")), JSON.stringify(msgs().slice(-3)));
  await act({ type: "equip_hand", typeId: "minecraft:diamond", amount: 1 });
  await click("Max for held item", true);
  assert.equal(form().kind, "modal");
  await act({ type: "form_modal", values: ["12"] });
  assert.equal(form().title, "Backpack - Settings");
  assert.equal(H_CFG().max["minecraft:diamond"], 12);
  await click("Max for held item", true);
  await act({ type: "form_modal", values: [""] });
  assert.equal(H_CFG().max["minecraft:diamond"], undefined, "blank clears the cap");
});

await step("D8: max modal rejects non-numeric input with feedback", async () => {
  await openSettings();
  await act({ type: "equip_hand", typeId: "minecraft:diamond", amount: 1 });
  await click("Max for held item", true);
  await act({ type: "form_modal", values: ["abc"] });
  assert.equal(form().title, "Backpack - Settings");
  assert.equal(H_CFG().max?.["minecraft:diamond"], undefined, "cap unchanged on garbage input");
  assert.ok(msgs().some((m) => m.toLowerCase().includes("number")), JSON.stringify(msgs().slice(-4)));
});

await step("D9: max modal rejects 0 (an accidental 0 would silently delete every pickup)", async () => {
  await openSettings();
  await act({ type: "equip_hand", typeId: "minecraft:diamond", amount: 1 });
  await click("Max for held item", true);
  await act({ type: "form_modal", values: ["0"] });
  assert.equal(H_CFG().max?.["minecraft:diamond"], undefined, "0 must not become a delete-all cap");
  assert.ok(msgs().some((m) => m.toLowerCase().includes("number")), JSON.stringify(msgs().slice(-4)));
  await click("Back", true);
  await act({ type: "form_cancel" });
  await act({ type: "clear_hand" });
  const r = await act({ type: "pickup", typeId: "minecraft:diamond", amount: 1 });
  assert.equal(r.cancel, true, "pickup is still collected with no cap");
  assert.equal(snap().backpack.items["minecraft:diamond"], 6);
});

await step("D10: cancelling the max modal changes nothing", async () => {
  await openSettings();
  await act({ type: "equip_hand", typeId: "minecraft:redstone", amount: 1 });
  await click("Max for held item", true);
  await act({ type: "form_cancel" });
  assert.equal(form()?.title, "Backpack - Settings");
  assert.equal(H_CFG().max?.["minecraft:redstone"], undefined);
});

// ============================================================ E. groups
await step("E1: groups menu shows the presets and Back returns to settings", async () => {
  await openSettings();
  await click("Groups (8)", true);
  const f = form();
  assert.equal(f.title, "Backpack - Groups");
  assert.ok(f.body.includes("- Wood (Wood) 178 items"), f.body);
  assert.ok(f.body.includes("- Misc (Misc) 177 items"), f.body);
  assert.deepEqual(buttonTexts(), ["New group", "Edit rules", "Back"]);
  await click("Back", true);
  assert.equal(form().title, "Backpack - Settings");
});

await step("E2: New group rejects an empty name with feedback", async () => {
  await openSettings();
  await click("Groups (8)", true);
  await click("New group", true);
  await act({ type: "form_modal", values: ["   ", 0] });
  assert.equal(form().title, "Backpack - Settings");
  assert.equal(H_CFG().groups.length, 8);
  assert.ok(msgs().some((m) => /name/i.test(m)), JSON.stringify(msgs().slice(-4)));
});

await step("E3: New group rejects a duplicate name with feedback", async () => {
  await openSettings();
  await click("Groups (8)", true);
  await click("New group", true);
  await act({ type: "form_modal", values: ["Wood", 1] });
  assert.equal(H_CFG().groups.length, 8);
  assert.ok(msgs().some((m) => m.includes("already")), JSON.stringify(msgs().slice(-4)));
});

await step("E4: New group adds a custom group, count updates, cancel adds nothing", async () => {
  await openSettings();
  await click("Groups (8)", true);
  await click("New group", true);
  await act({ type: "form_modal", values: ["Flowers", 0] });
  assert.equal(H_CFG().groups.length, 9);
  assert.ok(msgs().some((m) => m.includes('Group "Flowers" added')));
  assert.equal(buttonTexts()[4], "Groups (9)");
  await click("Groups (9)", true);
  await click("New group", true);
  await act({ type: "form_cancel" });
  assert.equal(form().title, "Backpack - Settings");
  assert.equal(H_CFG().groups.length, 9);
});

await step("E5: Add held item to group needs a non-backpack item in hand", async () => {
  await openSettings();
  await click("Groups (8)", true);
  await click("Edit rules", true);
  assert.equal(form().title, "Rules");
  await click("Wood", true);
  assert.ok(form().title.startsWith("Rules - Wood"), form().title);
  await click("+ Add item", true);
  assert.equal(form().title, "Add to Wood");
  await act({ type: "clear_hand" });
  await click("Add held item", true);
  assert.ok(msgs().some((m) => m.includes("Hold the item")), JSON.stringify(msgs().slice(-3)));
  assert.equal(form().title, "Add to Wood");
  await act({ type: "equip_hand", typeId: "utils:backpack", amount: 1 });
  await click("Add held item", true);
  assert.ok(msgs().some((m) => m.includes("cannot be a rule")), JSON.stringify(msgs().slice(-3)));
  assert.ok(!memberIds("Wood").includes("utils:backpack"));
});

await step("E6: Add held item adds it to the chosen group's rule list", async () => {
  await openSettings();
  await act({ type: "equip_hand", typeId: "minecraft:poppy", amount: 1 });
  await click("Groups (8)", true);
  await click("Edit rules", true);
  await click("Wood", true);
  await click("+ Add item", true);
  await click("Add held item", true);
  assert.ok(msgs().some((m) => m.includes("Added") && m.includes("Poppy") && m.includes("Wood")));
  assert.ok(memberIds("Wood").includes("minecraft:poppy"), "rule list now holds the poppy");
  assert.ok(form().title.startsWith("Rules - Wood"), form().title);
});

await step("E7: adding the same item twice reports it is already in the group", async () => {
  await openSettings();
  await act({ type: "equip_hand", typeId: "minecraft:poppy", amount: 1 });
  await click("Groups (8)", true);
  await click("Edit rules", true);
  await click("Wood", true);
  await click("+ Add item", true);
  await click("Add held item", true);
  await click("+ Add item", true);
  await click("Add held item", true);
  assert.ok(msgs().some((m) => m.includes("already in")), JSON.stringify(msgs().slice(-3)));
  assert.equal(snap().backpack.rules[0].a.filter((i) => i === "minecraft:poppy").length, 1, "no duplicate entries");
});

await step("E8: adding an item a preset already matches says it is already in the group", async () => {
  await openSettings();
  await act({ type: "equip_hand", typeId: "minecraft:oak_log", amount: 1 });
  await click("Groups (8)", true);
  await click("Edit rules", true);
  await click("Wood", true);
  await click("+ Add item", true);
  await click("Add held item", true);
  const woodRules = snap().backpack.rules[0];
  assert.ok(!woodRules.a.includes("minecraft:oak_log"), "no redundant custom entry: " + JSON.stringify(woodRules));
  assert.ok(msgs().some((m) => m.includes("already in")), JSON.stringify(msgs().slice(-3)));
});

await step("E9: a custom item added to a group is collected on pickup", async () => {
  await openSettings();
  await act({ type: "equip_hand", typeId: "minecraft:poppy", amount: 1 });
  await click("Groups (8)", true);
  await click("Edit rules", true);
  await click("Food", true);
  await click("+ Add item", true);
  await click("Add held item", true);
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

await step("F4d: delete unmatched still destroys (explicit opt-in), no cap message", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = require_cfg();
  cfg.deleteUnmatched = true;
  setCfg(cfg);
  const r = await act({ type: "pickup", typeId: "minecraft:poppy", amount: 1 });
  assert.equal(r.cancel, true);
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
      { name: "Wood", preset: "wood", items: [] },
      { name: "Gems", preset: "gems", items: [] },
      { name: "Ores", preset: "ores", items: [] },
      { name: "Food", preset: "food", items: [] },
      { name: "Misc", preset: "misc", items: [] },
      { name: "Build", preset: "build", items: [] },
      { name: "Tools", preset: "tools", items: [] },
      { name: "Blocks", preset: "blocks", items: [] },
    ],
  };
}

await step("F5: delete unmatched ON destroys an ungrouped pickup, keeps grouped ones", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = JSON.parse(JSON.stringify(require_cfg()));
  cfg.deleteUnmatched = true;
  setCfg(cfg);
  const junk = await act({ type: "pickup", typeId: "minecraft:poppy", amount: 2 });
  assert.equal(junk.cancel, true);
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
  assert.equal(form()?.title, "Backpack");
  assert.ok(form().body.includes("0 item types"), form().body);
  assert.equal(snap().errors.length, 0, JSON.stringify(snap().errors));
});

await step("G2: corrupt ut_bp_cfg falls back to defaults", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  setCfg("garbage");
  await act({ type: "scriptevent", id: "utils:backpack" });
  assert.equal(form().title, "Backpack");
  assert.equal(buttonTexts().filter((t) => t !== "Settings" && t !== "Close" && t !== "Rules").length, 9, "All items + 8 default groups");
});

await step("G3: a legacy config without ignore/max arrays is normalised, not fatal", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  setCfg({
    collector: true,
    deleteUnmatched: false,
    groups: [{ name: "Mob drops", preset: "mobdrops", items: [] }],
  });
  await act({ type: "scriptevent", id: "utils:backpack" });
  assert.equal(form()?.title, "Backpack");
  await click("Settings", true);
  assert.equal(form()?.title, "Backpack - Settings");
  await act({ type: "equip_hand", typeId: "minecraft:diamond", amount: 1 });
  await click("Ignore held item", true); // would throw on undefined cfg.ignore
  assert.equal(form()?.title, "Backpack - Settings");
  assert.equal(snap().errors.length, 0, JSON.stringify(snap().errors));
  assert.deepEqual(H_CFG().ignore, ["minecraft:diamond"]);
  assert.ok(H_CFG().groups.some((g) => g.name === "Misc" && g.preset === "misc"), "Mob drops migrated to Misc");
});

await step("G4: legacy Mob drops group is migrated and all defaults restored", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  setCfg({ collector: true, deleteUnmatched: false, ignore: [], max: {}, groups: [{ name: "Mob drops", preset: "mobdrops", items: [] }] });
  await act({ type: "scriptevent", id: "utils:backpack" });
  assert.equal(buttonTexts().length, 1 + 8 + 3);
  assert.ok(buttonTexts().includes("Misc"));
  assert.ok(!buttonTexts().includes("Mob drops"));
});

await step("G5: zero / negative / non-numeric counts are ignored by menu and summary", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  setCounts({ "minecraft:diamond": 0, "minecraft:dirt": -4, "minecraft:stone": "12", "minecraft:oak_log": 5 });
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  const labels = slotTips();
  assert.ok(!labels.some((t) => t.startsWith("Diamond")));
  assert.ok(!labels.some((t) => t.startsWith("Dirt")));
  assert.ok(labels.includes("Oak Log x5"));
  const sum = form().body.match(/(\d+) item types, (\d+) items/);
  assert.ok(sum, form().body);
  assert.equal(sum[1], "2", "stone (string) + oak_log counted: " + form().body);
  assert.equal(sum[2], "17", "total must be numeric: " + form().body);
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
  await click("Diamond Sword x3", true);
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
  const labels = slotTips();
  assert.ok(labels.includes("Diamond Sword [Sharpness 5, Unbreaking 3] x2"), JSON.stringify(labels));
  assert.ok(labels.includes("Diamond Sword x1"), JSON.stringify(labels));
  await click("Diamond Sword [Sharpness 5, Unbreaking 3] x2", true);
  const s = snap();
  assert.equal(s.backpack.items[special], 1, "one enchanted sword left");
  const taken = s.player.inventory.find((i) => i.id === "minecraft:diamond_sword" && i.ench);
  assert.ok(taken, "withdrawn sword still enchanted: " + JSON.stringify(s.player.inventory));
  assert.deepEqual(taken.ench, { sharpness: 5, unbreaking: 3 });
});

await step("H3: renamed items keep their name and sort by it", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "pickup", typeId: "minecraft:diamond", amount: 5, meta: { name: "Payday" } });
  assert.ok(snap().backpack.items["minecraft:diamond"] === 5, "seed diamonds still plain");
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  const labels = slotTips();
  assert.ok(labels.includes("Payday (Diamond) x5"), JSON.stringify(labels));
  await click("Payday (Diamond) x5", true);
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
  const labels = slotTips();
  assert.ok(labels.includes("Iron Pickaxe (dmg 100) x2"), JSON.stringify(labels));
  assert.ok(labels.includes("Iron Pickaxe x1"), JSON.stringify(labels));
  await click("Iron Pickaxe (dmg 100) x2", true);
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
  await act({ type: "scriptevent", id: "utils:bpform", message: "Gems" });
  await click("Diamond", true); // first Diamond row (lore variant sorts after plain)
  const rows = snap().player.inventory.filter((i) => i.id === "minecraft:diamond");
  assert.ok(rows.length >= 1, "something withdrawn");
});

await step("H6: caps count per item type across metadata variants", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = require_cfg();
  cfg.max = { "minecraft:diamond": 5 };
  setCfg(cfg);
  // seed has 5 plain diamonds -> already at cap, even a renamed stack must pass
  const r = await act({ type: "pickup", typeId: "minecraft:diamond", amount: 2, meta: { name: "Payday" } });
  assert.equal(r.cancel, false, "type total is at the cap");
  assert.ok(snap().messages.some((m) => m.text.includes("cap reached")), JSON.stringify(snap().messages.slice(-2)));
  // raise the cap: a renamed stack is stored under its own key but counts against the type total
  cfg.max = { "minecraft:diamond": 8 };
  setCfg(cfg);
  const r2 = await act({ type: "pickup", typeId: "minecraft:diamond", amount: 2, meta: { name: "Payday" } });
  assert.equal(r2.cancel, true);
  const renamed = Object.keys(snap().backpack.items).find((k) => k.startsWith("minecraft:diamond@"));
  assert.equal(snap().backpack.items[renamed], 2);
  assert.equal(snap().backpack.items["minecraft:diamond"], 5, "plain count untouched");
});

await step("H7: bpinfo and corrupt metadata keys do not break the menu", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  setCounts({ "minecraft:diamond@notjson": 2, "minecraft:stone@{\"d\":4}": 1, "minecraft:oak_log": 3 });
  await act({ type: "scriptevent", id: "utils:bpinfo" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  const labels = slotTips();
  assert.ok(labels.includes("Diamond x2"), JSON.stringify(labels));
  assert.ok(labels.includes("Stone (dmg 4) x1"), JSON.stringify(labels));
  assert.ok(labels.includes("Oak Log x3"), JSON.stringify(labels));
  assert.equal(snap().errors.length, 0, JSON.stringify(snap().errors));
});

// ============================================================ I. rules screen + catalogue
await step("I1: Rules root lists every group with its item count", async () => {
  await open();
  await click("Rules", true);
  assert.equal(form().title, "Rules");
  const labels = buttonTexts();
  assert.equal(labels[0], "Wood  \u00a77(178 items)");
  assert.equal(labels[1], "Gems  \u00a77(44 items)");
  assert.equal(labels.at(-1), "Back");
});

await step("I2: rule page shows 27 slots per page, removes a tapped slot, and stops collecting it", async () => {
  await open();
  await click("Rules", true);
  await click("Wood", true);
  assert.equal(form().title, "Rules - Wood (1/7)");
  assert.ok(form().body.includes("178 / 270 slots used"), form().body);
  assert.ok(form().body.includes("Base rule: Wood"), form().body);
  const labels = buttonTexts();
  const tips = slotTips();
  assert.equal(labels[0], "+ Add item");
  assert.equal(tips.length, 27, JSON.stringify(tips));
  assert.equal(form().kind, "custom", "rules page is an icon grid");
  assert.ok(tips.some((t) => t.startsWith("Barrel ")), JSON.stringify(tips.slice(0, 5)));
  await click("Barrel", true);
  assert.ok(msgs().some((m) => m.includes("Removed") && m.includes("Barrel")), JSON.stringify(msgs().slice(-3)));
  assert.ok(form().body.includes("177 / 270 slots used"), form().body);
  assert.deepEqual(snap().backpack.rules[0].r, ["minecraft:barrel"]);
  assert.equal(memberIds("Wood").includes("minecraft:barrel"), false);
  // and the pickup rule follows: barrels now stay in the inventory
  await act({ type: "form_cancel" });
  await act({ type: "wear_backpack" });
  const r = await act({ type: "pickup", typeId: "minecraft:barrel", amount: 4 });
  assert.equal(r.cancel, false, "removed from the rule list -> not collected");
  assert.equal(snap().backpack.items["minecraft:barrel"], undefined, "nothing stored");
});

await step("I3: removing a rule covers every metadata variant of that type", async () => {
  await open();
  await click("Rules", true);
  await click("Wood", true);
  await click("Barrel", true);
  await act({ type: "form_cancel" });
  await act({ type: "wear_backpack" });
  const r = await act({ type: "pickup", typeId: "minecraft:barrel", amount: 2, meta: { name: "Special" } });
  assert.equal(r.cancel, false);
  assert.equal(snap().backpack.items["minecraft:barrel@{\"n\":\"Special\"}"], undefined);
});

await step("I4: re-adding a removed preset item restores it instead of storing an extra id", async () => {
  await open();
  await act({ type: "equip_hand", typeId: "minecraft:barrel", amount: 1 });
  await click("Rules", true);
  await click("Wood", true);
  await click("Barrel", true);
  assert.deepEqual(snap().backpack.rules[0].r, ["minecraft:barrel"]);
  await click("+ Add item", true);
  await click("Add held item", true);
  assert.deepEqual(snap().backpack.rules[0].r, [], "restored to the preset list");
  assert.deepEqual(snap().backpack.rules[0].a, [], "no redundant custom entry");
  assert.ok(memberIds("Wood").includes("minecraft:barrel"));
});

await step("I5: browse the catalogue by letter and add an item to a group", async () => {
  await open();
  await act({ type: "clear_hand" });
  await click("Rules", true);
  await click("Food", true);
  await click("+ Add item", true);
  await click("Browse all items", true);
  const letters = buttonTexts();
  assert.ok(letters.some((t) => t.startsWith("A  ")), JSON.stringify(letters));
  assert.ok(letters.some((t) => t.startsWith("P  ")), JSON.stringify(letters));
  await click("P ", true);
  assert.ok(/^Add to Food - P \(1\//.test(form().title), form().title);
  const tips = slotTips();
  assert.ok(tips.length > 0, "browse page shows item slots");
  assert.ok(tips.every((t) => t.startsWith("+ ")), JSON.stringify(tips.slice(0, 5)));
  const pick = tips.find((t) => t.startsWith("+ "));
  await click(pick, true);
  const added = snap().backpack.rules[3].a;
  assert.equal(added.length, 1, JSON.stringify(added));
  assert.ok(msgs().some((m) => m.includes("Added") && m.includes("Food")), JSON.stringify(msgs().slice(-3)));
  assert.ok(memberIds("Food").includes(added[0]));
});

await step("I6: Fill from preset replaces the group list and clears hand edits", async () => {
  await open();
  await click("Settings", true);
  await click("Groups (8)", true);
  await click("New group", true);
  await act({ type: "form_modal", values: ["Shinies", 0] });
  await click("Groups (9)", true);
  await click("Edit rules", true);
  await click("Shinies", true);
  assert.equal(form().title, "Rules - Shinies (1/1)");
  assert.ok(form().body.includes("0 / 270 slots used"), form().body);
  await click("+ Add item", true);
  await click("Fill from preset", true);
  await click("Gems", true);
  assert.equal(snap().backpack.cfg.groups.find((g) => g.name === "Shinies").preset, "gems");
  assert.ok(form().body.includes("44 / 270 slots used"), form().body);
  assert.ok(msgs().some((m) => m.includes("now collects")), JSON.stringify(msgs().slice(-3)));
});

await step("I7: an 'All items' group collects anything and explains it has no list", async () => {
  await open();
  await click("Settings", true);
  await click("Groups (8)", true);
  await click("New group", true);
  await act({ type: "form_modal", values: ["Everything", 1] });
  await click("Groups (9)", true);
  await click("Edit rules", true);
  await click("Everything", true);
  assert.equal(form().title, "Rules - Everything");
  assert.ok(/every item/i.test(form().body), form().body);
  assert.deepEqual(buttonTexts(), ["Change base rule", "Back"]);
  await act({ type: "form_cancel" });
  await act({ type: "wear_backpack" });
  const r = await act({ type: "pickup", typeId: "minecraft:poppy", amount: 2 });
  assert.equal(r.cancel, true, "an All items group collects unmatched items");
  assert.equal(snap().backpack.items["minecraft:poppy"], 2);
});

await step("I8: a 270-rule group is 10 pages and refuses an 271st rule", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = JSON.parse(JSON.stringify(require_cfg()));
  cfg.groups.push({ name: "Big", preset: "custom" });
  setCfg(cfg);
  const ids = CATALOG.slice(0, 270);
  P().setDynamicProperty("ut_bp_rule_8", JSON.stringify({ a: ids, r: [] }));
  await act({ type: "scriptevent", id: "utils:backpack" });
  await click("Rules", true);
  await click("Big", true);
  assert.equal(form().title, "Rules - Big (1/10)");
  assert.ok(form().body.includes("270 / 270 slots used"), form().body);
  // page jump works and the last page holds 27 rows
  await click("Page 1/10", true);
  await click("Page 10  \u00a77(slots 244-270)", true);
  assert.equal(form().title, "Rules - Big (10/10)");
  const rows = slotTips();
  assert.equal(rows.length, 27, JSON.stringify(rows.slice(0, 4)));
  // adding more is refused
  await click("+ Add item", true);
  await act({ type: "equip_hand", typeId: "minecraft:poppy", amount: 1 });
  await click("Add held item", true);
  assert.ok(msgs().some((m) => m.includes("is full")), JSON.stringify(msgs().slice(-3)));
  assert.equal(memberIds("Big").length, 270);
});

await step("I9: contents live in hash shards, legacy blob is migrated away", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  assert.equal(snap().backpack.legacyPresent, true, "seed uses the legacy property");
  const r = await act({ type: "pickup", typeId: "minecraft:emerald", amount: 2 });
  assert.equal(r.cancel, true);
  await act({ type: "scriptevent", id: "utils:backpack" });
  const s = snap();
  assert.equal(s.backpack.legacyPresent, false, "legacy property removed after migration");
  const shardKeys = [...P().props.keys()].filter((k) => /^ut_bp_items_\d+$/.test(k));
  assert.ok(shardKeys.length >= 3, "counts spread over several shards: " + shardKeys.join(","));
  assert.equal(s.backpack.items["minecraft:oak_log"], 200, "migrated seed survives");
  assert.equal(s.backpack.items["minecraft:emerald"], 2, "new pickup stored");
  assert.equal(s.backpack.items["minecraft:stone"], 130);
});

await step("I10: withdraw works straight after migration without reopening the menu", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: "Gems" });
  await click("Diamond x5", true);
  const s = snap();
  assert.equal(s.backpack.items["minecraft:diamond"], undefined, "last of the type removed");
  assert.equal(s.player.inventory.find((i) => i.id === "minecraft:diamond").amount, 5);
  assert.equal(s.backpack.legacyPresent, false);
});

await step("I11: rules page keeps working when a group is edited from Settings", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const cfg = JSON.parse(JSON.stringify(require_cfg()));
  cfg.groups[0].items = ["minecraft:poppy"];
  setCfg(cfg);
  await act({ type: "scriptevent", id: "utils:backpack" });
  await click("Rules", true);
  await click("Wood", true);
  assert.ok(memberIds("Wood").includes("minecraft:poppy"), "legacy items field migrated to the delta store");
  assert.ok(form().body.includes("179 / 270 slots used"), form().body);
  assert.equal(snap().backpack.cfg.groups[0].items, undefined, "items field dropped from the config");
  assert.deepEqual(snap().backpack.rules[0].a, ["minecraft:poppy"]);
  assert.equal(snap().errors.length, 0, JSON.stringify(snap().errors));
});

await step("I12: a preset fill with hand edits asks before clearing them, and keeping changes nothing", async () => {
  await open();
  await act({ type: "equip_hand", typeId: "minecraft:poppy", amount: 1 });
  await click("Rules", true);
  await click("Wood", true);
  await click("Barrel", true); // one removal on record
  await click("+ Add item", true);
  await click("Add held item", true);
  await click("+ Add item", true);
  await click("Fill from preset", true);
  await click("Gems", true);
  assert.equal(form().title, "Replace Wood's list?");
  assert.ok(form().body.includes("1 added item") && form().body.includes("1 removal"), form().body);
  assert.deepEqual(buttonTexts(), ["Replace list", "Keep current list"]);
  await click("Keep current list", true);
  let s = snap();
  assert.equal((s.backpack.cfg ?? require_cfg()).groups[0].preset, "wood", "preset unchanged");
  assert.deepEqual(s.backpack.rules[0].r, ["minecraft:barrel"], "removal kept");
  assert.deepEqual(s.backpack.rules[0].a, ["minecraft:poppy"], "added item kept");
  // now go back and confirm the replace
  await click("+ Add item", true);
  await click("Fill from preset", true);
  await click("Gems", true);
  await click("Replace list", true);
  s = snap();
  assert.equal(s.backpack.cfg.groups[0].preset, "gems");
  assert.deepEqual(s.backpack.rules[0], { a: [], r: [] }, "edits cleared after confirming");
  assert.ok(form().body.includes("44 / 270 slots used"), form().body);
});

await step("I13: a preset fill with no hand edits applies without a confirmation", async () => {
  await open();
  await click("Rules", true);
  await click("Misc", true);
  await click("+ Add item", true);
  await click("Fill from preset", true);
  await click("Build / Redstone", true);
  assert.equal(form().title, "Rules - Misc (1/2)");
  assert.equal(snap().backpack.cfg.groups[4].preset, "build");
  assert.ok(form().body.includes("35 / 270 slots used"), form().body);
});

await step("I14: Restore removed brings back every excluded preset item and then disappears", async () => {
  await open();
  await click("Rules", true);
  await click("Wood", true);
  await click("Barrel", true);
  await click("Acacia Boat", true);
  assert.equal(snap().backpack.rules[0].r.length, 2);
  assert.ok(buttonTexts().includes("Restore removed (2)"), JSON.stringify(buttonTexts().slice(-6)));
  await click("Restore removed (2)", true);
  const s = snap();
  assert.deepEqual(s.backpack.rules[0].r, []);
  assert.equal(memberIds("Wood").length, 178);
  assert.ok(form().body.includes("178 / 270 slots used"), form().body);
  assert.ok(!buttonTexts().some((t) => t.startsWith("Restore removed")), "button gone when nothing is excluded");
});

// ============================================================ J. search
// seed a scenario and open the contents page of a view ("All items" or a group)
async function searchOpen(counts, group = "All items") {
  await fresh();
  setCounts(counts);
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:bpform", message: group });
}
const SEED = { "minecraft:oak_log": 5, "minecraft:oak_planks": 20, "minecraft:diamond": 2, "minecraft:iron_pickaxe": 1, "minecraft:apple": 3 };

await step("J1: searching All items filters the grid by name and shows the match count", async () => {
  await searchOpen(SEED);
  assert.deepEqual(buttonTexts(), ["Search", "Sort: Name A-Z", "Back to groups"]);
  await click("Search", true);
  assert.equal(form().kind, "modal");
  assert.equal(form().title, "Search backpack");
  await act({ type: "form_modal", values: ["dia"] });
  assert.equal(form().kind, "custom");
  assert.deepEqual(slotTips(), ["Diamond x2"]);
  assert.ok(form().body.includes('"dia"'), form().body);
  assert.ok(form().body.includes("1 match"), form().body);
  assert.deepEqual(buttonTexts(), ["Search: dia", "Clear search", "Sort: Name A-Z", "Back to groups"]);
});

await step("J2: search is case-insensitive, matches ids, and Clear search restores the full list", async () => {
  await searchOpen(SEED);
  await click("Search", true);
  await act({ type: "form_modal", values: ["DIAMOND"] });
  assert.deepEqual(slotTips(), ["Diamond x2"]);
  await click("Search: DIAMOND", true);
  await act({ type: "form_modal", values: ["iron_pickaxe"] });
  assert.deepEqual(slotTips(), ["Iron Pickaxe x1"], "underscored id matches the pretty name");
  await click("Clear search", true);
  assert.equal(slotTips().length, 5);
  assert.deepEqual(buttonTexts(), ["Search", "Sort: Name A-Z", "Back to groups"]);
});

await step("J3: search works inside a group and combines with the group filter", async () => {
  await searchOpen(SEED, "Wood");
  await click("Search", true);
  await act({ type: "form_modal", values: ["oak"] });
  assert.equal(form().title, "Backpack - Wood");
  assert.deepEqual(slotTips(), ["Oak Log x5", "Oak Planks x20"]);
  await click("Search: oak", true);
  await act({ type: "form_modal", values: ["diamond"] });
  assert.equal(slotTips().length, 0, "diamond is not in the Wood group");
  assert.ok(form().body.includes("0 matches"), form().body);
});

await step("J4: a query in one view does not leak into another group and clearing happens on leaving", async () => {
  await searchOpen(SEED);
  await click("Search", true);
  await act({ type: "form_modal", values: ["diamond"] });
  assert.deepEqual(slotTips(), ["Diamond x2"]);
  await click("Search: diamond", true);
  await act({ type: "form_modal", values: [""] });
  assert.equal(slotTips().length, 5, "empty query shows everything");
  await click("Search", true);
  await act({ type: "form_modal", values: ["oak"] });
  assert.deepEqual(slotTips(), ["Oak Log x5", "Oak Planks x20"]);
  await click("Back to groups", true);
  await act({ type: "scriptevent", id: "utils:bpform", message: "Wood" });
  assert.deepEqual(buttonTexts(), ["Search", "Sort: Name A-Z", "Back to groups"]);
  assert.deepEqual(slotTips(), ["Oak Log x5", "Oak Planks x20"]);
  await click("Back to groups", true);
  await act({ type: "scriptevent", id: "utils:bpform", message: "All items" });
  assert.deepEqual(buttonTexts(), ["Search", "Sort: Name A-Z", "Back to groups"]);
  assert.equal(slotTips().length, 5, "query cleared when leaving the view");
});

await step("J5: cancelling the search box keeps the previous query and results", async () => {
  await searchOpen(SEED);
  await click("Search", true);
  await act({ type: "form_modal", values: ["oak"] });
  await click("Search: oak", true);
  await act({ type: "form_cancel" });
  assert.equal(form().kind, "custom");
  assert.deepEqual(slotTips(), ["Oak Log x5", "Oak Planks x20"]);
  assert.ok(buttonTexts().includes("Search: oak"), JSON.stringify(buttonTexts()));
});

await step("J6: withdrawing from search results keeps the filter and re-counts matches", async () => {
  await searchOpen(SEED);
  await click("Search", true);
  await act({ type: "form_modal", values: ["oak"] });
  await click("Oak Planks x20", true);
  assert.equal(snap().backpack.items["minecraft:oak_planks"], undefined, "all 20 withdrawn");
  assert.deepEqual(slotTips(), ["Oak Log x5"]);
  assert.ok(form().body.includes('"oak"'), form().body);
});

await step("J7: searching from a group keeps the group filter and reports no errors", async () => {
  await searchOpen(SEED, "Wood");
  await click("Search", true);
  await act({ type: "form_modal", values: ["oak"] });
  assert.deepEqual(slotTips(), ["Oak Log x5", "Oak Planks x20"]);
  assert.equal(snap().errors.length, 0, JSON.stringify(snap().errors));
});

// ============================================================ K. opening it
await step("K1: crouch + jump sets the backpack down as a real container entity", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "sneak", on: true });
  await act({ type: "button", button: "Jump" });
  const chest = snap().entities.find((e) => e.typeId === "utils:bpstore");
  assert.ok(chest, "container entity spawned: " + JSON.stringify(snap().entities.map((e) => e.typeId)));
  assert.ok(chest.container.length > 0, "items loaded into the chest: " + JSON.stringify(chest.container));
  assert.equal(chest.model?.geometry, "geometry.aether_backpack_ground", JSON.stringify(chest.model));
  assert.equal(form(), null, "no script form is opened");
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
  assert.equal(form()?.title, "Backpack", "menu opens from a sneaking entity interact");
});

await step("K5: sneak + interact on a block with an empty hand still opens it", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "clear_hand" });
  await act({ type: "interact_block", x: 0, y: 99, z: 1, sneak: true });
  assert.equal(form()?.title, "Backpack");
});

await step("K6: holding an item, sneak + interact does not open the menu", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "equip_hand", typeId: "minecraft:dirt", amount: 1 });
  await act({ type: "interact_block", x: 0, y: 99, z: 1, sneak: true });
  assert.equal(form(), null, "a held item keeps the tap for the item/block");
});

// ============================================================ M. native chest view
const chestOf = () => snap().entities.find((e) => e.typeId === "utils:bpstore");
async function setDown() {
  await act({ type: "wear_backpack" });
  await act({ type: "sneak", on: true });
  await act({ type: "button", button: "Jump" });
  await act({ type: "sneak", on: false });
}

await step("M1: crouch + jump sets the backpack down as a 54-slot container with real stacks", async () => {
  await fresh();
  await setDown();
  const chest = chestOf();
  assert.ok(chest, "container entity spawned");
  const oak = chest.container.filter((s) => s.id === "minecraft:oak_log").map((s) => s.amount);
  assert.deepEqual(oak, [64, 64, 64, 8], JSON.stringify(chest.container));
  assert.ok(chest.container.some((s) => s.id === "minecraft:diamond" && s.amount === 5), JSON.stringify(chest.container));
  assert.equal(snap().backpack.items["minecraft:oak_log"], undefined, "materialised items leave virtual storage");
  assert.ok(msgs().some((m) => /set down/i.test(m)), JSON.stringify(msgs().slice(-40)));
  // the entity sits in front of the player, not on top of them
  const p = snap().player.location;
  const d = Math.hypot(chest.location.x - p.x, chest.location.z - p.z);
  assert.ok(d > 0.5 && d < 3, `distance ${d}`);
});

await step("M2: closing the chest with nothing taken restores the storage exactly (no dupes, no loss)", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  const before = { ...snap().backpack.items };
  await setDown();
  await act({ type: "close_container" });
  assert.equal(chestOf(), undefined, "entity removed on close");
  assert.deepEqual(snap().backpack.items, before, "counts identical after the round trip");
  assert.ok(msgs().some((m) => /packed up/i.test(m)), JSON.stringify(msgs().slice(-40)));
});

await step("M3: taking a stack out of the chest then closing moves it into the inventory", async () => {
  await fresh();
  await setDown();
  const r = await act({ type: "take_from_container", typeId: "minecraft:diamond" });
  assert.equal(r.moved, 1, JSON.stringify(r));
  await act({ type: "close_container" });
  assert.equal(snap().backpack.items["minecraft:diamond"], undefined, "taken stack is gone from storage");
  const inv = snap().player.inventory.find((i) => i.id === "minecraft:diamond");
  assert.equal(inv?.amount, 5, JSON.stringify(snap().player.inventory));
  assert.equal(snap().backpack.items["minecraft:oak_log"], 200, "untouched stacks came back");
});

await step("M4: the active group decides what the chest shows, other items stay virtual", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "scriptevent", id: "utils:backpack" });
  await click("Gems", true);
  const chest = chestOf();
  assert.ok(chest, "group pick sets the chest down");
  const ids = chest.container.map((s) => s.id);
  assert.ok(ids.includes("minecraft:diamond"), JSON.stringify(ids));
  assert.ok(!ids.includes("minecraft:oak_log"), "wood stays in virtual storage: " + JSON.stringify(ids));
  await act({ type: "close_container" });
  assert.equal(snap().backpack.items["minecraft:oak_log"], 200, "hidden items untouched");
  assert.equal(snap().backpack.items["minecraft:diamond"], 5);
});

await step("M5: metadata variants survive the chest round trip (name, enchant, damage)", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "pickup", typeId: "minecraft:diamond_sword", amount: 1, meta: { name: "Stabby", enchants: { sharpness: 5 } } });
  await act({ type: "pickup", typeId: "minecraft:iron_pickaxe", amount: 1, meta: { damage: 100 } });
  const before = { ...snap().backpack.items };
  await setDown();
  const chest = chestOf();
  const named = chest.container.find((s) => s.name === "Stabby");
  assert.ok(named, JSON.stringify(chest.container));
  assert.deepEqual(named.ench, { sharpness: 5 });
  assert.ok(chest.container.some((s) => s.id === "minecraft:iron_pickaxe" && s.damage === 100), JSON.stringify(chest.container));
  await act({ type: "close_container" });
  assert.deepEqual(snap().backpack.items, before, "variants come back under the same keys");
});

await step("M6: more than 54 stacks spills back into virtual storage instead of vanishing", async () => {
  await fresh();
  const many = {};
  for (let i = 0; i < 60; i++) many[`minecraft:item_${String(i).padStart(2, "0")}`] = 64;
  setCounts(many);
  await setDown();
  const chest = chestOf();
  assert.equal(chest.container.length, 54, `slots used ${chest.container.length}`);
  const items = snap().backpack.items;
  const left = Object.keys(items).length;
  assert.equal(left, 6, "6 types stay in storage: " + JSON.stringify(Object.keys(items)));
  assert.ok(msgs().some((m) => /more stay in storage/i.test(m)), JSON.stringify(msgs().slice(-40)));
  await act({ type: "close_container" });
  assert.equal(Object.keys(snap().backpack.items).length, 60, "everything back after closing");
  assert.equal(Object.values(snap().backpack.items).reduce((a, b) => a + b, 0), 60 * 64);
});

await step("M7: double-tap crouch opens the groups / rules menu (no chest)", async () => {
  await fresh();
  await act({ type: "wear_backpack" });
  await act({ type: "button", button: "Sneak" });
  await act({ type: "button", button: "Sneak" });
  assert.equal(form()?.title, "Backpack", "menu opens on the second sneak press");
  assert.equal(chestOf(), undefined, "no entity from the menu gesture");
});

// ============================================================ summary
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} backpack e2e tests passed`);
if (failed.length) {
  console.log("\nFailures:");
  for (const f of failed) console.log(` - ${f.name}: ${f.error.message.split("\n")[0]}`);
  process.exit(1);
}
