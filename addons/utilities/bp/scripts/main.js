import { EntityDamageCause, system, world } from "@minecraft/server";
import { CONFIG } from "./config.js";
import { clearRuntime, isWearingJetpack, releaseEffects, tickFlight } from "./flight.js";
import { renderHud } from "./hud.js";
import { grabOrRelease, releaseTether, tickTether } from "./tether.js";
import { initOmnitool } from "./mining.js";

// The omnitool works off a block-break event, so it only needs subscribing.
initOmnitool();

// Proves at boot that the pack loaded and which flight model is active.
console.log("[jetpack] scripts loaded: impulse servo + steady effect fallback");

// The omnitool removes extra blocks with `setblock ... destroy`, which needs
// script commands to be allowed. Say so out loud at boot instead of failing
// silently the first time a player mines.
// Must wait for a tick: module top level runs in early execution, where world
// access is not allowed yet (subscriptions are, world.getDimension is not).
system.run(() => {
  try {
    const probe = world.getDimension("overworld").runCommand("time query gametime");
    console.log(`[omnitool] script commands ok (probe ${probe?.successCount})`);
  } catch (err) {
    console.warn(`[omnitool] script commands unavailable: ${err}`);
  }
});

// ---------------------------------------------------------------------------
// 1. Control loop: 10 Hz flight update + HUD for every equipped player.
// ---------------------------------------------------------------------------
let hudTick = 0;
system.runInterval(() => {
  hudTick++;
  const drawHud = hudTick % 4 === 0; // 5 Hz is plenty for an action bar
  for (const player of world.getAllPlayers()) {
    try {
      const info = tickFlight(player);
      let tow;
      if (info.equipped) {
        tow = tickTether(player);
      } else {
        releaseTether(player, true);
      }
      if (drawHud) renderHud(player, info, tow);
    } catch (err) {
      console.warn(`[jetpack] tick failed for ${player.name}: ${err}`);
    }
  }
}, CONFIG.tickInterval);

// ---------------------------------------------------------------------------
// 2. The jetpack cushions every landing, no slow_falling effect needed.
// ---------------------------------------------------------------------------
world.beforeEvents.entityHurt.subscribe((event) => {
  try {
    if (event.hurtEntity?.typeId !== "minecraft:player") return;
    if (event.damageSource?.cause !== EntityDamageCause.fall) return;
    if (!isWearingJetpack(event.hurtEntity)) return;
    event.cancel = true;
  } catch {
    /* ignore */
  }
});

// ---------------------------------------------------------------------------
// 3. Punch a mob to tow it, punch it again to drop it.
// ---------------------------------------------------------------------------
world.afterEvents.entityHitEntity.subscribe((event) => {
  try {
    const attacker = event.damagingEntity;
    const target = event.hitEntity;
    if (!attacker || !target) return;
    if (attacker.typeId !== "minecraft:player") return;
    if (target.typeId === "minecraft:player") return;
    if (!isWearingJetpack(attacker)) return;
    grabOrRelease(attacker, target);
  } catch {
    /* ignore */
  }
});

// ---------------------------------------------------------------------------
// 4. Cleanup so a towed mob is never left holding a dead owner reference.
// ---------------------------------------------------------------------------
world.afterEvents.entityDie.subscribe((event) => {
  try {
    if (event.deadEntity?.typeId === "minecraft:player") {
      // A dead player must not respawn still holding a fly permit.
      releaseEffects(event.deadEntity);
      releaseTether(event.deadEntity, true);
    }
  } catch {
    /* ignore */
  }
});

world.afterEvents.playerLeave.subscribe((event) => {
  try {
    clearRuntime(event.playerId);
  } catch {
    /* ignore */
  }
});
