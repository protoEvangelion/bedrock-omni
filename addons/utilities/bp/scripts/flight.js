import { EquipmentSlot } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";
import { MODE, applyFuel, computeFlight } from "./physics.js";

const S = "\u00a7"; // section sign kept as an escape so the source stays ASCII
const runtime = new Map();
const links = new Map();
let fxTick = 0;

// Per-player link state.
//   remote     : true = impulses are ignored, this player is on status effects
//   hoverTicks : how long we have been hovering without slowing down
//   sfCd       : refresh cooldown for the steady slow_falling effect
const link = (id) => {
  let l = links.get(id);
  if (!l) {
    l = { remote: false, hoverTicks: 0, sfCd: 0 };
    links.set(id, l);
  }
  return l;
};

function rt(id) {
  let r = runtime.get(id);
  if (!r) {
    r = { equipped: false, thrusting: false, mode: MODE.OFF, onboarded: false };
    runtime.set(id, r);
  }
  return r;
}

export function clearRuntime(id) {
  runtime.delete(id);
  links.delete(id);
}

export function isRemoteLink(id) {
  return links.get(id)?.remote === true;
}

export function isWearingJetpack(player) {
  try {
    const equippable = player.getComponent("minecraft:equippable");
    if (!equippable) return false;
    const chest = equippable.getEquipment(EquipmentSlot.Chest);
    return !!chest && chest.typeId === IDS.item;
  } catch {
    return false;
  }
}

export function getFuel(player) {
  const stored = player.getDynamicProperty(IDS.fuelProp);
  return typeof stored === "number" ? stored : CONFIG.fuel.max;
}

function readState(player) {
  return {
    y: player.location.y,
    fuel: getFuel(player),
    sprinting: !!player.isSprinting,
    jumping: !!player.isJumping,
    sneaking: !!player.isSneaking,
    gliding: !!player.isGliding,
    creativeFlying: !!player.isFlying,
    onGround: !!player.isOnGround,
    v: player.getVelocity(),
    view: player.getViewDirection(),
  };
}

// The two nozzles sit behind the chest, offset left/right of the body.
function nozzlePositions(player) {
  const loc = player.location;
  const yaw = ((player.getRotation()?.y ?? 0) * Math.PI) / 180;
  const forwardX = -Math.sin(yaw);
  const forwardZ = Math.cos(yaw);
  const rightX = Math.cos(yaw);
  const rightZ = Math.sin(yaw);
  return [-0.3, 0.3].map((side) => ({
    x: loc.x - forwardX * 0.45 + rightX * side,
    y: loc.y + 0.85,
    z: loc.z - forwardZ * 0.45 + rightZ * side,
  }));
}

function onboard(player) {
  try {
    if (player.getDynamicProperty(IDS.seenProp) === true) return;
    player.setDynamicProperty(IDS.seenProp, true);
    player.sendMessage(
      [
        `${S}bAether MK2 online.${S}r`,
        `${S}7- Sprint while moving: fast flight along your look direction`,
        `${S}7- Look up to climb, look down to dive, hold jump for a boost`,
        `${S}7- Sneak cuts the engine (normal walking and falling)`,
        `${S}7- Aether Omnitool: mining cuts a 5x5 face, logs fell the whole tree`,
        `${S}7- Sneak while mining = precision mode (one block, no area)`,
        `${S}7- Punch a mob to tow it, punch again to drop it`,
      ].join("\n"),
    );
  } catch {
    /* ignore */
  }
}

function effect(player, name, ticks, amplifier) {
  try {
    player.addEffect(name, ticks, { amplifier, showParticles: false, showIcon: false });
  } catch {
    /* ignore */
  }
}

function clear(player, name) {
  try {
    player.removeEffect(name);
  } catch {
    /* ignore */
  }
}

/**
 * Runs one control tick for a player. Returns HUD data.
 */
export function tickFlight(player) {
  const equipped = isWearingJetpack(player);
  const r = rt(player.id);
  r.equipped = equipped;

  if (!equipped) {
    r.thrusting = false;
    r.mode = MODE.OFF;
    releaseEffects(player);
    return { equipped: false };
  }

  if (!r.onboarded) {
    r.onboarded = true;
    onboard(player);
  }

  const state = readState(player);
  const cmd = computeFlight(state, CONFIG);
  const l = link(player.id);

  // --- guest detection -----------------------------------------------------
  // The servo commands a hover sink rate of a few cm per tick. If the player
  // keeps plummeting, the client is authoritative and the impulse was dropped:
  // flip that one player to effects. Detection is per player, so the host (who
  // does get impulses) keeps the good flight feel.
  const force = CONFIG.remote.force;
  if (force === "always") l.remote = true;
  else if (force === "never") l.remote = false;
  else {
    if (cmd.mode === MODE.HOVER) l.hoverTicks++;
    else l.hoverTicks = 0;
    if (
      !l.remote &&
      cmd.mode === MODE.HOVER &&
      l.hoverTicks > CONFIG.remote.detectAfterTicks &&
      state.v.y < CONFIG.remote.detectSinkRate
    ) {
      l.remote = true;
      try {
        console.log(`[jetpack] ${player.name} ignores impulses: effect flight from now on`);
      } catch {
        /* ignore */
      }
    }
  }

  if (l.remote) {
    applyEffectFlight(player, state, cmd, l);
  } else {
    try {
      // One small impulse per tick is the servo. Physics (gravity, drag,
      // collision) stays client side, which is what makes it feel smooth.
      if (cmd.vertical !== 0 || cmd.horizontal.x !== 0 || cmd.horizontal.z !== 0) {
        player.applyKnockback(cmd.horizontal, cmd.vertical);
      }
    } catch {
      /* entity gone mid-tick */
    }
  }

  // --- fuel ---------------------------------------------------------------
  const fuel = applyFuel(state.fuel, cmd.fuelDelta, CONFIG);
  if (fuel !== state.fuel) {
    try {
      player.setDynamicProperty(IDS.fuelProp, fuel);
    } catch {
      /* ignore */
    }
  }

  // --- thruster FX --------------------------------------------------------
  const thrusting = cmd.throttle > 0;
  fxTick++;
  // Boost gets a full stream, hover every other tick: keeps the particle
  // budget honest on a 20 Hz loop.
  const emitFx = thrusting && (cmd.mode === MODE.BOOST || fxTick % 2 === 0);
  if (emitFx) {
    try {
      for (const pos of nozzlePositions(player)) {
        player.dimension.spawnParticle(IDS.thrusterParticle, pos);
      }
      if (cmd.mode === MODE.BOOST && Math.random() < 0.4) {
        player.dimension.spawnParticle(IDS.boostParticle, {
          x: player.location.x,
          y: player.location.y + 0.6,
          z: player.location.z,
        });
      }
    } catch {
      /* particle errors must never break flight */
    }
  }

  if (thrusting !== r.thrusting) {
    try {
      if (thrusting) {
        player.playSound("fire.ignite", {
          volume: cmd.mode === MODE.BOOST ? 0.45 : 0.25,
          pitch: cmd.mode === MODE.BOOST ? 1.7 : 0.9,
        });
      } else {
        player.playSound("fire.ignite", { volume: 0.2, pitch: 0.7 });
      }
    } catch {
      /* ignore */
    }
  }

  r.thrusting = thrusting;
  r.mode = cmd.mode;

  return { equipped: true, mode: cmd.mode, fuel, remote: l.remote };
}

export function releaseEffects(player) {
  clear(player, "levitation");
  clear(player, "speed");
  clear(player, "slow_falling");
}

/**
 * Effect-based flight for players whose client ignores impulses.
 *
 * Rule: steady state. Whatever regime the player is in, ONE effect stays
 * applied for the whole regime. Never duty-cycle the effect - adding and
 * removing levitation every few ticks is exactly what made the world bob.
 * Altitude is simply not locked here; a drift-free hold is impossible with
 * effects, so hover just descends gently.
 */
function applyEffectFlight(player, state, cmd, l) {
  const fb = CONFIG.fallback;
  const look = state.view.y;
  const grounded = cmd.mode === MODE.IDLE || cmd.mode === MODE.DRY || cmd.mode === MODE.OFF;

  if (grounded || state.onGround) {
    releaseEffects(player);
    return;
  }

  l.sfCd = Math.max(0, l.sfCd - 1);

  // Horizontal boost: one speed level instead of a velocity servo.
  if (cmd.mode === MODE.BOOST) effect(player, "speed", 20, fb.speedAmp);
  else clear(player, "speed");

  const climbing = state.jumping || look > 0.15;
  const diving = !state.jumping && look < -0.15;

  if (climbing) {
    clear(player, "slow_falling");
    // Constant amplifier for the whole climb: a steady rise, not a jolt.
    effect(player, "levitation", 20, fb.climbAmp);
    return;
  }

  if (diving) {
    clear(player, "levitation");
    clear(player, "slow_falling");
    return;
  }

  // Level flight / hover: levitation off, cushions on. No altitude correction,
  // therefore nothing that can oscillate.
  clear(player, "levitation");
  if (l.sfCd === 0) {
    effect(player, "slow_falling", fb.slowFallTicks, 0);
    l.sfCd = fb.refreshTicks;
  }
}
