// Prints measured flight performance so the README numbers stay honest.
// Usage: node tests/bench.mjs
import { register } from "node:module";
register("./mock-loader.mjs", import.meta.url);

const mock = await import("./mock-server.mjs");
const { CONFIG } = await import("../jetpack/bp/scripts/config.js");
await import("../jetpack/bp/scripts/main.js");

const { MockPlayer, advance, reset, state } = mock;

const SECONDS = 8;
const TICKS = SECONDS * 20;

function run(label, setup) {
  reset();
  const player = new MockPlayer({ y: 5000 });
  player.equipJetpack();
  state.players.push(player);
  setup(player);
  const y0 = player.location.y;
  advance(TICKS);
  const horizontal = Math.hypot(player.velocity.x, player.velocity.z) * 20;
  const vertical = player.velocity.y * 20;
  console.log(
    `${label.padEnd(26)} horizontal ${horizontal.toFixed(1).padStart(6)} b/s   vertical ${vertical.toFixed(1).padStart(7)} b/s   altitude change ${(player.location.y - y0).toFixed(1).padStart(8)} blocks`,
  );
}

console.log(`vanilla sprint for reference:    horizontal    5.6 b/s   (no jetpack)`);
run("sprint, level look", (p) => {
  p.isSprinting = true;
  p.setLook(0, 0);
});
run("sprint, look up 45 deg", (p) => {
  p.isSprinting = true;
  p.setLook(0, -45);
});
run("sprint + jump", (p) => {
  p.isSprinting = true;
  p.isJumping = true;
  p.setLook(0, 0);
});
run("sprint, look down 70 deg", (p) => {
  p.isSprinting = true;
  p.setLook(0, 70);
});
run("no sprint (hover)", (p) => p.setLook(0, 0));
run("sneak (engine off)", (p) => {
  p.isSprinting = true;
  p.isSneaking = true;
});

// Endurance: how long does a full tank last at full boost?
if (CONFIG.fuel.infinite) {
  console.log("\nfuel: infinite (config.fuel.infinite = true), no endurance limit");
  process.exit(0);
}

reset();
const player = new MockPlayer({ y: 5000 });
player.equipJetpack();
state.players.push(player);
player.isSprinting = true;
player.setLook(0, 0);
let ticks = 0;
while ((player.getDynamicProperty("jp_fuel") ?? 100) > 0 && ticks < 5000) {
  advance(1);
  ticks++;
  player.location.y = 5000; // stay airborne so it cannot refuel
}
console.log(`\nfull tank at full boost: ${(ticks / 20).toFixed(1)} s before the engine cuts out`);
