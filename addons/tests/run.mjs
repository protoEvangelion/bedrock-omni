// Headless test suite.
//  - pure math tests for flight/tether/HUD
//  - integration tests that load the real pack scripts against a fake
//    @minecraft/server and step a tiny physics loop
import assert from "node:assert/strict";
import { register } from "node:module";

register("./mock-loader.mjs", import.meta.url);

const mock = await import("./mock-server.mjs");
const { CONFIG } = await import("../utils/bp/scripts/config.js");
// The action-bar HUD is disabled for players; the tests still assert its text.
CONFIG.hud.enabled = true;
const { MODE, applyFuel, computeFlight, tetherDecision } = await import("../utils/bp/scripts/physics.js");
const { buildHudText } = await import("../utils/bp/scripts/hud.js");
await import("../utils/bp/scripts/main.js");

const { MockMob, MockPlayer, advance, emit, reset, state } = mock;

const results = [];
function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, error });
  }
}

const baseState = (over) => ({
  fuel: 100,
  sprinting: false,
  jumping: false,
  sneaking: false,
  gliding: false,
  creativeFlying: false,
  onGround: false,
  v: { x: 0, y: 0, z: 0 },
  view: { x: 0, y: 0, z: 1 },
  ...over,
});

const horizontalSpeed = (p) => Math.hypot(p.velocity.x, p.velocity.z);
// Config with the tank switched on, used to test the finite-fuel behaviour.
const FINITE_FUEL = { ...CONFIG, fuel: { ...CONFIG.fuel, infinite: false } };
const lastBar = () => state.actionBars[state.actionBars.length - 1] ?? "";

// --------------------------------------------------------------- pure math
test("sneak cuts the engine", () => {
  const cmd = computeFlight(baseState({ sneaking: true }), CONFIG);
  assert.equal(cmd.mode, MODE.IDLE);
  assert.equal(cmd.vertical, 0);
  assert.deepEqual(cmd.horizontal, { x: 0, z: 0 });
});

test("walking on the ground gets no thrust and refuels", () => {
  const cmd = computeFlight(baseState({ onGround: true, sprinting: false }), CONFIG);
  assert.equal(cmd.mode, MODE.IDLE);
  assert.equal(cmd.vertical, 0);
  assert.ok(cmd.fuelDelta > 0, "should refuel on the ground");
});

test("empty tank falls (finite fuel config)", () => {
  const cmd = computeFlight(baseState({ fuel: 0, sprinting: true }), FINITE_FUEL);
  assert.equal(cmd.mode, MODE.DRY);
  assert.equal(cmd.vertical, 0);
});

test("infinite fuel never drains and never reports DRY", () => {
  const flying = computeFlight(baseState({ fuel: 0, sprinting: true }), CONFIG);
  assert.equal(flying.mode, MODE.BOOST);
  assert.equal(flying.fuelDelta, 0);
  const hovering = computeFlight(baseState({ fuel: 0 }), CONFIG);
  assert.equal(hovering.mode, MODE.HOVER);
  assert.equal(hovering.fuelDelta, 0);
});

test("elytra / creative flight is left alone", () => {
  assert.equal(computeFlight(baseState({ gliding: true, sprinting: true }), CONFIG).mode, MODE.OFF);
  assert.equal(computeFlight(baseState({ creativeFlying: true }), CONFIG).mode, MODE.OFF);
});

test("sprinting pushes hard along the look direction", () => {
  const cmd = computeFlight(baseState({ sprinting: true }), CONFIG);
  assert.equal(cmd.mode, MODE.BOOST);
  assert.ok(cmd.horizontal.z > 0.3, `expected forward thrust, got ${cmd.horizontal.z}`);
  assert.equal(cmd.horizontal.x, 0);
});

test("looking up climbs", () => {
  const cmd = computeFlight(baseState({ sprinting: true, view: { x: 0, y: 0.707, z: 0.707 } }), CONFIG);
  assert.ok(cmd.vertical > 0.1, `expected climb, got ${cmd.vertical}`);
});

test("looking down dives hard", () => {
  const cmd = computeFlight(baseState({ sprinting: true, view: { x: 0, y: -1, z: 0 } }), CONFIG);
  assert.ok(cmd.vertical < -0.3, `expected dive, got ${cmd.vertical}`);
});

test("sprinting on the ground dashes instead of levitating", () => {
  const cmd = computeFlight(baseState({ sprinting: true, onGround: true, v: { x: 0, y: 0, z: 0.2 } }), CONFIG);
  assert.equal(cmd.mode, MODE.BOOST);
  assert.equal(cmd.vertical, 0, "no lift while grounded without jump");
  assert.ok(cmd.horizontal.z > 0.2, "should still push forward");
});

test("looking up takes off from the ground", () => {
  const cmd = computeFlight(
    baseState({ sprinting: true, onGround: true, view: { x: 0, y: 0.707, z: 0.707 } }),
    CONFIG,
  );
  assert.ok(cmd.vertical > 0);
});

test("a fast fall is never braked while sprinting", () => {
  const cmd = computeFlight(baseState({ sprinting: true, v: { x: 0, y: -1.2, z: 0 } }), CONFIG);
  assert.equal(cmd.vertical, 0);
  assert.ok(cmd.horizontal.z > 0.3, "horizontal thrust must still apply");
});

test("jump overrides the vertical target upward", () => {
  const cmd = computeFlight(baseState({ sprinting: true, jumping: true, view: { x: 0, y: -1, z: 0 } }), CONFIG);
  assert.ok(cmd.vertical > 0, "jump should always climb");
});

test("hover cushions a fall instead of letting it run", () => {
  const cmd = computeFlight(baseState({ v: { x: 0, y: -1.5, z: 0 } }), CONFIG);
  assert.equal(cmd.mode, MODE.HOVER);
  assert.ok(cmd.vertical > 0, "should push back up");
  assert.ok(cmd.vertical <= CONFIG.hover.maxImpulse);
  assert.deepEqual(cmd.horizontal, { x: 0, z: 0 }, "hover must never add horizontal speed");
});

test("fuel math clamps both ends", () => {
  assert.equal(applyFuel(99, 5, CONFIG), 100);
  assert.equal(applyFuel(1, -50, CONFIG), 0);
  assert.equal(applyFuel(50, 0, CONFIG), 50);
});

test("tether anchor sits behind the player", () => {
  const d = tetherDecision({ x: 0, y: 64, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 65.1, z: -2.6 }, CONFIG);
  assert.ok(Math.abs(d.distance) < 0.01, `anchor should be where the mob is, got ${d.distance}`);
  assert.equal(d.shouldMove, false);
});

test("tether drags a distant mob and releases a lost one", () => {
  const near = tetherDecision({ x: 0, y: 64, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 64, z: 20 }, CONFIG);
  assert.equal(near.shouldMove, true);
  assert.equal(near.shouldRelease, false);
  const far = tetherDecision({ x: 0, y: 64, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 64, z: 60 }, CONFIG);
  assert.equal(far.shouldRelease, true);
});

test("hud text shows a bar, the percentage and the mode", () => {
  assert.ok(buildHudText({ fuel: 0, mode: MODE.BOOST, fuelInfinite: true }).includes("INF"));
  const full = buildHudText({ fuel: 100, mode: MODE.BOOST });
  assert.ok(full.includes("100%"));
  assert.ok(full.includes("BOOST"));
  assert.equal((full.match(/\u2588/g) ?? []).length, 10);
  const low = buildHudText({ fuel: 40, mode: MODE.HOVER });
  assert.equal((low.match(/\u2588/g) ?? []).length, 4);
  const towing = buildHudText({ fuel: 80, mode: MODE.BOOST, tetherName: "Cow", tetherDistance: 12.4 });
  assert.ok(towing.includes("Cow"));
  assert.ok(towing.includes("12m"));
});

// ------------------------------------------------------------ integration
function freshPlayer(options) {
  reset();
  const player = new MockPlayer(options);
  player.equipJetpack();
  state.players.push(player);
  // The pack now arms on a quick double-tap of jump; do that for airborne
  // players so the rest of the jetpack physics tests start armed.
  if (player.location.y > 0) {
    for (const jump of [true, false, true, false]) {
      player.isJumping = jump;
      advance(1);
    }
    // arming itself produced impulses/sounds; ignore those in assertions
    state.knockbacks.length = 0;
    state.particles.length = 0;
    state.sounds.length = 0;
    state.effects.length = 0;
  }
  return player;
}

test("level sprint flight reaches jetpack speed and holds altitude", () => {
  const player = freshPlayer({ y: 120 });
  player.isSprinting = true;
  player.setLook(0, 0);
  advance(80);
  const speed = horizontalSpeed(player);
  assert.ok(speed >= 1.0, `expected >= 1.0 blocks/tick, got ${speed.toFixed(2)}`);
  assert.ok(player.location.y > 118, `altitude drifted to ${player.location.y.toFixed(2)}`);
  assert.ok(lastBar().includes("BOOST"), `hud was "${lastBar()}"`);
  if (!CONFIG.fuel.infinite) assert.ok(player.getDynamicProperty("jp_fuel") < 100, "fuel should drain");
  else assert.ok((player.getDynamicProperty("jp_fuel") ?? 100) === 100, "infinite fuel must not drain");
  assert.ok(state.particles.some((p) => p.name === "jetpack:thruster"), "should spawn thruster particles");
});

test("sprint + look down dives far faster than hover", () => {
  const diver = freshPlayer({ y: 200 });
  diver.isSprinting = true;
  diver.setLook(0, 70);
  advance(40);
  assert.ok(diver.velocity.y < -1.0, `dive speed was ${diver.velocity.y.toFixed(2)}`);

  const hoverer = freshPlayer({ y: 200 });
  hoverer.setLook(0, 70);
  advance(40);
  assert.ok(hoverer.velocity.y > -0.6, `hover sink was ${hoverer.velocity.y.toFixed(2)}`);
});

test("without sprint there is no horizontal assist at all", () => {
  const player = freshPlayer({ y: 150 });
  advance(40);
  assert.ok(horizontalSpeed(player) < 0.01, `got ${horizontalSpeed(player)}`);
  assert.ok(player.velocity.y > -0.6, `sink too fast: ${player.velocity.y}`);
});

test("the host keeps using impulses and never applies effects", () => {
  const player = freshPlayer({ y: 300 });
  player.setLook(0, 0);
  advance(80);
  assert.equal(state.effects.length, 0, "no status effects needed for the host");
  assert.ok(player.velocity.y > -0.6, "hover held");
});

test("a remote client switches to effect-based flight", () => {
  const player = freshPlayer({ y: 300 });
  player.ignoreKnockback = true; // guest: their device owns movement
  advance(80); // hovering, impulse ignored -> detection fires
  player.isSprinting = true;
  player.setLook(0, -50); // looking up
  advance(20);
  assert.ok(state.effects.some((e) => e.id === "levitation" && e.amplifier > 1), "levitation should lift them");
  assert.ok(state.effects.some((e) => e.id === "speed"), "speed effect for the fast run");
  assert.ok(lastBar().includes("(eff)"), `hud was "${lastBar()}"`);
});

test("a remote client not sprinting gets a cushioned descent", () => {
  const player = freshPlayer({ y: 300 });
  player.ignoreKnockback = true;
  advance(80);
  assert.ok(state.effects.some((e) => e.id === "slow_falling"));
});

test("dedicated-server mode forces effect flight for everyone", () => {
  const before = CONFIG.fuel.infinite;
  const prevForce = CONFIG.remote.force;
  CONFIG.remote.force = "always";
  try {
    const player = freshPlayer({ y: 300 });
    player.isSprinting = true;
    player.setLook(0, -50);
    advance(10);
    assert.ok(state.effects.some((e) => e.id === "levitation"), "levitation applied immediately");
    assert.equal(state.knockbacks.length, 0, "no point sending impulses to a server-side player");
  } finally {
    CONFIG.remote.force = prevForce;
    CONFIG.fuel.infinite = before;
  }
});

test("sneaking gives a normal free fall and no thrust", () => {
  const player = freshPlayer({ y: 200 });
  player.isSprinting = true;
  player.isSneaking = true;
  advance(40);
  assert.equal(state.knockbacks.length, 0, "engine should be fully off");
  assert.ok(player.velocity.y < -1.5, `expected free fall, got ${player.velocity.y}`);
});

test("landing with the jetpack cancels fall damage", () => {
  const player = freshPlayer({ y: 100 });
  const event = { hurtEntity: player, damageSource: { cause: "fall" }, damage: 12, cancel: false };
  emit("before:entityHurt", event);
  assert.equal(event.cancel, true);

  const unarmoured = { hurtEntity: new MockPlayer(), damageSource: { cause: "fall" }, damage: 12, cancel: false };
  emit("before:entityHurt", unarmoured);
  assert.equal(unarmoured.cancel, false);

  const lava = { hurtEntity: player, damageSource: { cause: "fire" }, damage: 5, cancel: false };
  emit("before:entityHurt", lava);
  assert.equal(lava.cancel, false, "only fall damage is cancelled");
});

test("punching a mob tows it and punching again releases it", () => {
  const player = freshPlayer({ y: 100 });
  const cow = new MockMob("minecraft:cow", { x: 0, y: 100, z: 5 });
  state.entities.push(cow);
  // Towing now needs the separate Tractor Beam tool in the main hand.
  player.equipment.set("Mainhand", { typeId: "utils:tractortool", amount: 1 });

  // The beam is fired with USE on the mob now, not attack.
  emit("after:playerInteractWithEntity", { player, target: cow });
  assert.equal(player.getDynamicProperty("jp_tether"), cow.id);
  assert.equal(cow.getDynamicProperty("jp_owner"), player.id);

  player.location.y = 130; // fly up
  advance(10);
  const followed = state.teleports.filter((t) => t.id === cow.id);
  assert.ok(followed.length > 0, "mob should be teleported to follow");
  assert.ok(cow.location.y > 120, `mob did not come along: y=${cow.location.y}`);

  emit("after:itemUse", { source: player, itemStack: { typeId: "utils:tractortool" } });
  assert.equal(player.getDynamicProperty("jp_tether"), undefined);
  assert.equal(cow.getDynamicProperty("jp_owner"), undefined);
});

test("removing the jetpack drops the towed mob", () => {
  const player = freshPlayer({ y: 100 });
  const pig = new MockMob("minecraft:pig", { x: 0, y: 100, z: 4 });
  state.entities.push(pig);
  emit("after:entityHitEntity", { damagingEntity: player, hitEntity: pig });
  player.equipment.delete("Chest");
  advance(4);
  assert.equal(player.getDynamicProperty("jp_tether"), undefined);
});

test("hud shows INF and a full bar when fuel is unlimited", () => {
  const player = freshPlayer({ y: 400 });
  player.isSprinting = true;
  player.setLook(0, 0);
  player.setDynamicProperty("jp_fuel", 1);
  advance(20);
  assert.ok(lastBar().includes("INF"), `hud was "${lastBar()}"`);
  assert.ok(lastBar().includes("BOOST"), `hud was "${lastBar()}"`);
  assert.equal((lastBar().match(/\u2588/g) ?? []).length, 10);
  assert.equal(player.getDynamicProperty("jp_fuel") ?? 100, 1, "fuel untouched when unlimited");
});

test("players are told the controls exactly once", () => {
  const player = freshPlayer({ y: 100 });
  advance(6);
  assert.equal(state.messages.length, 1);
  assert.ok(state.messages[0].includes("Sprint"));
  advance(6);
  assert.equal(state.messages.length, 1, "onboarding must not repeat");
});

// ---------------------------------------------------------------- gun
function freshGunPlayer() {
  reset();
  const player = new MockPlayer({ y: 100 });
  player.rotation = { x: 0, y: 0 };
  player.equipment.set("Mainhand", { typeId: "utils:machinegun", amount: 1 });
  state.players.push(player);
  return player;
}

test("the machine gun fires a whole burst on one trigger pull", () => {
  const player = freshGunPlayer();
  const before = state.sounds.length;
  emit("after:itemUse", { source: player, itemStack: { typeId: "utils:machinegun" } });
  advance(CONFIG.gun.roundsPerBurst * CONFIG.gun.ticksBetweenRounds + 4);
  const shots = state.sounds.slice(before).filter((s) => s.id === "random.bow").length;
  assert.ok(shots >= CONFIG.gun.roundsPerBurst, `expected ${CONFIG.gun.roundsPerBurst} shot sounds, got ${shots}`);
});

test("the machine gun also fires from the block-interaction trigger", () => {
  const player = freshGunPlayer();
  const before = state.sounds.length;
  emit("after:playerInteractWithBlock", {
    player,
    itemStack: { typeId: "utils:machinegun" },
    block: { x: 0, y: 0, z: 0 },
  });
  advance(CONFIG.gun.roundsPerBurst * CONFIG.gun.ticksBetweenRounds + 4);
  assert.ok(state.sounds.slice(before).filter((s) => s.id === "random.bow").length >= CONFIG.gun.roundsPerBurst, "interaction must start a burst too");
});

test("the machine gun stops firing when it is not held", () => {
  const player = freshGunPlayer();
  emit("after:itemUse", { source: player, itemStack: { typeId: "utils:machinegun" } });
  advance(2);
  player.equipment.delete("Mainhand");
  const before = state.particles.length;
  advance(20);
  assert.equal(state.particles.length, before, "a holstered gun must not keep firing");
});

// ---------------------------------------------------------------- lantern
test("the miner's lantern grants night vision while held", () => {
  reset();
  const player = new MockPlayer({ y: 100 });
  player.equipment.set("Mainhand", { typeId: "utils:minerslantern", amount: 1 });
  state.players.push(player);
  advance(CONFIG.lantern.checkTicks * 2);
  assert.ok(player.effects.has("night_vision"), "night vision must be active while the lantern is in hand");

  // off hand counts too
  player.equipment.delete("Mainhand");
  player.effects.delete("night_vision");
  player.equipment.set("Offhand", { typeId: "utils:minerslantern", amount: 1 });
  advance(CONFIG.lantern.checkTicks * 2);
  assert.ok(player.effects.has("night_vision"), "the lantern should also work from the off hand");
});

// ---------------------------------------------------------------- storage box rules
const boxRules = await import("../utils/bp/scripts/boxdata.js");
const boxCfg = boxRules.defaultConfig();
const boxItems = boxRules.defaultBox();

test("box rules: matching group items are stored, others deleted when deleteUnmatched", () => {
  const strict = boxRules.defaultConfig();
  strict.deleteUnmatched = true;
  const wood = boxRules.applyPickup(boxItems, strict, "minecraft:oak_log", 8);
  assert.equal(wood.store, 8);
  assert.equal(wood.destroy, 0);
  const junk = boxRules.applyPickup(boxItems, strict, "minecraft:poppy", 1);
  assert.equal(junk.destroy, 1);
  assert.equal(junk.store, 0);
});

test("box rules: collector off passes everything through", () => {
  const cfg = boxRules.defaultConfig();
  cfg.collector = false;
  const r = boxRules.applyPickup(boxItems, cfg, "minecraft:oak_log", 4);
  assert.equal(r.pass, 4);
  assert.equal(r.store, 0);
});

test("box rules: ignored item passes through to the player", () => {
  const cfg = boxRules.defaultConfig();
  cfg.ignore.push("minecraft:oak_log");
  const r = boxRules.applyPickup(boxItems, cfg, "minecraft:oak_log", 4);
  assert.equal(r.pass, 4);
});

test("box rules: max cap deletes the overflow", () => {
  const cfg = boxRules.defaultConfig();
  cfg.max["minecraft:oak_log"] = 10;
  const box = { items: { "minecraft:oak_log": 7 } };
  const r = boxRules.applyPickup(box, cfg, "minecraft:oak_log", 6);
  assert.equal(r.store, 3);
  assert.equal(r.destroy, 3);
});

test("box storage: add, remove and sorted listing with stack counts", () => {
  const box = boxRules.defaultBox();
  boxRules.addToBox(box, "minecraft:oak_log", 130);
  boxRules.addToBox(box, "minecraft:diamond", 5);
  assert.equal(boxRules.removeFromBox(box, "minecraft:oak_log", 65), 65);
  assert.equal(box.items["minecraft:oak_log"], 65);
  const rows = boxRules.listItems(box, boxRules.defaultConfig(), "all");
  assert.equal(rows[0].id, "minecraft:oak_log");
  assert.equal(rows[0].stacks, 2);
  const gems = boxRules.listItems(box, boxRules.defaultConfig(), boxRules.defaultConfig().groups[1]);
  assert.equal(gems.length, 1);
  assert.equal(gems[0].id, "minecraft:diamond");
});

test("box presets classify common items", () => {
  assert.ok(boxRules.matchPreset("minecraft:oak_log", "wood"));
  assert.ok(boxRules.matchPreset("minecraft:iron_ore", "ore"));
  assert.ok(boxRules.matchPreset("minecraft:diamond", "ore"));
  // legacy preset names resolve to the merged ore matcher
  assert.ok(boxRules.matchPreset("minecraft:iron_ore", "ores"));
  assert.ok(boxRules.matchPreset("minecraft:diamond", "gems"));
  // tools also collect armor and armor never lands in blocks
  for (const id of ["minecraft:diamond_helmet", "minecraft:iron_chestplate", "minecraft:diamond_leggings", "minecraft:diamond_boots", "minecraft:shield", "minecraft:elytra", "minecraft:turtle_helmet"]) {
    assert.ok(boxRules.matchPreset(id, "tools"), id + " should be tools");
    assert.ok(!boxRules.matchPreset(id, "blocks"), id + " should not be blocks");
  }
  assert.ok(boxRules.matchPreset("minecraft:bread", "food"));
  assert.ok(boxRules.matchPreset("minecraft:bone", "misc"));
  assert.ok(boxRules.matchPreset("minecraft:paper", "misc"));
  assert.ok(boxRules.matchPreset("minecraft:red_dye", "misc"));
  assert.ok(boxRules.matchPreset("minecraft:magma_block", "misc"));
  assert.ok(boxRules.matchPreset("minecraft:stone", "blocks"));
  assert.ok(boxRules.matchPreset("minecraft:oak_planks", "blocks") === false);
  assert.ok(boxRules.matchPreset("minecraft:deepslate_bricks", "blocks"));
  assert.ok(boxRules.matchPreset("minecraft:redstone_block", "blocks") === false);
  assert.ok(boxRules.matchPreset("minecraft:red_carpet", "misc"));
  assert.ok(boxRules.matchPreset("minecraft:piston", "build"));
  assert.ok(boxRules.matchPreset("minecraft:observer", "build"));
  assert.ok(boxRules.matchPreset("minecraft:hopper", "build"));
  assert.ok(boxRules.matchPreset("minecraft:diamond_pickaxe", "tools"));
  assert.ok(boxRules.matchPreset("minecraft:iron_sword", "tools"));
  assert.ok(boxRules.matchPreset("minecraft:shears", "tools"));
  assert.ok(!boxRules.matchPreset("minecraft:dirt", "tools"));
  assert.ok(!boxRules.matchPreset("minecraft:poppy", "wood"));
});

// ---------------------------------------------------------------- reporting
const failed = results.filter((r) => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}`);
  if (!r.ok) console.log(`      ${r.error.message}`);
}
console.log(`\n${results.length - failed.length}/${results.length} tests passed`);
if (failed.length) process.exit(1);
