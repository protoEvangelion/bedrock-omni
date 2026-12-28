import { EquipmentSlot, system } from "@minecraft/server";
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
    l = {
      remote: false,
      hoverTicks: 0,
      sfCd: 0,
      anchorY: null,
      groundTicks: 0,
      flying: false,
      prevJump: false,
      lastJumpTap: -999,
      sfxCd: 0,
      fast: false,
    };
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

/** Last seen position for a player id, or undefined if we never ticked them. */
export function lastKnown(id) {
  const r = runtime.get(id);
  return r?.lastPos ? { ...r.lastPos, dimension: r.lastDim } : undefined;
}

export function isRemoteLink(id) {
  return links.get(id)?.remote === true;
}

export function isWearingJetpack(player) {
  try {
    const equippable = player.getComponent("minecraft:equippable");
    if (!equippable) return false;
    const chest = equippable.getEquipment(EquipmentSlot.Chest);
    return !!chest && (chest.typeId === IDS.item || chest.typeId === IDS.legacyItem || chest.typeId === IDS.backpack);
  } catch {
    return false;
  }
}

/** Engine switch. Absent property means "on", so existing players keep flying. */
export function isEngineOn(player) {
  try {
    return player.getDynamicProperty(IDS.onProp) !== false;
  } catch {
    return true;
  }
}

/**
 * Turn the whole pack on or off for one player. Off means: no impulses, no
 * effects, no altitude lock - just a normal player wearing a backpack.
 */
export function setEngine(player, on) {
  try {
    player.setDynamicProperty(IDS.onProp, !!on);
  } catch {
    /* ignore */
  }
  const l = link(player.id);
  l.anchorY = null;
  l.hoverTicks = 0;
  if (!on) releaseEffects(player);
  try {
    player.playSound(on ? "random.click" : "random.break", { volume: 0.6, pitch: on ? 1.4 : 0.7 });
    player.onScreenDisplay.setActionBar(
      on ? `${S}aJETPACK ON${S}r` : `${S}cJETPACK OFF${S}r ${S}7(no thrust, no hover)`,
    );
  } catch {
    /* ignore */
  }
  return !!on;
}

/**
 * One-line snapshot of everything the flight controller acts on. Used by the
 * `jetpack:debug` scriptevent, so diagnosis does not need guesswork.
 */
export function debugInfo(player) {
  const r = runtime.get(player.id);
  const l = links.get(player.id);
  const round = (n) => Math.round(n * 100) / 100;
  let move = { x: 0, y: 0 };
  try {
    move = player.inputInfo.getMovementVector();
  } catch {
    /* older client: no input info */
  }
  let v = { x: 0, y: 0, z: 0 };
  try {
    v = player.getVelocity();
  } catch {
    /* ignore */
  }
  let view = { x: 0, y: 0, z: 0 };
  try {
    view = player.getViewDirection();
  } catch {
    /* ignore */
  }
  return (
    `mode=${r?.mode ?? "?"} remote=${!!l?.remote} on=${isEngineOn(player)} ` +
    `sprint=${!!player.isSprinting} ground=${!!player.isOnGround} sneak=${!!player.isSneaking} ` +
    `jump=${!!player.isJumping} v=(${round(v.x)},${round(v.y)},${round(v.z)}) ` +
    `view=(${round(view.x)},${round(view.y)},${round(view.z)}) move=(${round(move.x)},${round(move.y)})`
  );
}

export function getFuel(player) {
  const stored = player.getDynamicProperty(IDS.fuelProp);
  return typeof stored === "number" ? stored : CONFIG.fuel.max;
}

const LIQUID_TYPES = new Set([
  "minecraft:lava",
  "minecraft:flowing_lava",
  "minecraft:water",
  "minecraft:flowing_water",
]);

function inLiquid(player) {
  try {
    const loc = player.location;
    const b = player.dimension.getBlock({ x: Math.floor(loc.x), y: Math.floor(loc.y + 0.2), z: Math.floor(loc.z) });
    return !!b && LIQUID_TYPES.has(b.typeId);
  } catch {
    return false;
  }
}

function readState(player) {
  // The movement input is client-reported and does reach the server, which makes
  // it the reliable intent signal when isSprinting does not arrive.
  let move = { x: 0, y: 0 };
  try {
    move = player.inputInfo.getMovementVector();
  } catch {
    /* older client */
  }
  return {
    inLiquid: inLiquid(player),
    y: player.location.y,
    fuel: getFuel(player),
    move,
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
        `${S}7- Road Tool: right-click to lay a flat 5x50 strip`,
        `${S}7- Engine switch: /scriptevent jetpack:off (or :on / :toggle)`,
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

/**
 * Pin a player's altitude. Runs on the effect path, where the client owns
 * position and velocity impulses are ignored. X/Z are taken from the player's
 * own location so walking still works; only Y is overwritten. keepVelocity is
 * kept so horizontal motion is not reset.
 */
function lockAltitude(player, anchorY, epsilon) {
  try {
    const loc = player.location;
    if (Math.abs(loc.y - anchorY) < epsilon) return;
    player.teleport(
      { x: loc.x, y: anchorY, z: loc.z },
      { dimension: player.dimension, keepVelocity: true },
    );
  } catch {
    /* entity gone or teleport refused - never break flight over it */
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

  // Remember where everyone is, every tick, including players without the pack.
  // It is the only way to answer "where was X last" once they log off.
  try {
    const loc = player.location;
    r.lastPos = { x: Math.round(loc.x * 10) / 10, y: Math.round(loc.y * 10) / 10, z: Math.round(loc.z * 10) / 10 };
    r.lastDim = player.dimension.id;
  } catch {
    /* entity gone mid-tick */
  }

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
  const l = link(player.id);

  // --- engine switch -------------------------------------------------------
  if (!isEngineOn(player)) {
    releaseEffects(player);
    l.anchorY = null;
    r.thrusting = false;
    r.mode = MODE.OFF;
    return { equipped: true, mode: MODE.OFF, fuel: state.fuel, remote: l.remote, disabled: true };
  }

  // --- ground latch --------------------------------------------------------
  // Treat the player as grounded for a few ticks after real contact so a single
  // flickering isOnGround tick cannot start the hover servo while walking.
  if (state.onGround) l.groundTicks = CONFIG.hover.groundLatchTicks;
  else l.groundTicks = Math.max(0, l.groundTicks - 1);
  const grounded = state.onGround || l.groundTicks > 0;

  // --- flight arming -------------------------------------------------------
  // Quick double-tap of jump arms the jetpack. While armed: hold jump = thruster
  // up, release = hold altitude, sprint = super speed, sneak = drop, touching
  // the ground disarms it again. When unarmed the pack does nothing at all (no
  // hover, no cushion), so ordinary jumps and falls behave like vanilla.
  const jumpEdge = state.jumping && !l.prevJump;
  l.prevJump = state.jumping;
  const doubleTapTicks = CONFIG.jetpack.doubleTapTicks;
  if (jumpEdge) {
    if (system.currentTick - (l.lastJumpTap ?? -999) <= doubleTapTicks) l.flying = true;
    l.lastJumpTap = system.currentTick;
  }
  if (grounded || state.sneaking) l.flying = false;
  // In lava/water a jump press cannot reliably be seen as a double tap, so
  // holding jump in a liquid arms the pack and acts as the thruster.
  if (state.inLiquid && state.jumping) l.flying = true;

  if (!l.flying) {
    releaseEffects(player);
    l.anchorY = null;
    l.hoverTicks = 0;
    l.sfxCd = 0;
    if (r.thrusting) {
      try {
        player.playSound("fire.ignite", { volume: 0.2, pitch: 0.7 });
      } catch {
        /* ignore */
      }
    }
    r.thrusting = false;
    r.mode = MODE.IDLE;
    return { equipped: true, mode: MODE.IDLE, fuel: state.fuel, remote: l.remote, disarmed: true };
  }

  // Thumbstick forward while flying = single-speed flight; super speed = double.
  // The game never reports isSprinting while airborne, so "sprint" is detected
  // as the stick pushed all the way forward (the same gesture sprint needs on
  // the ground) with hysteresis so it cannot flicker at the threshold.
  const moveX = state.move?.x ?? 0;
  const moveY = state.move?.y ?? 0;
  const moveMag = Math.hypot(moveX, moveY);
  const forwardInput = moveY > 0.3 || moveMag > 0.3;
  if (moveMag > 0.95) l.fast = true;
  else if (moveMag < 0.8) l.fast = false;
  const superSpeed = state.sprinting || l.fast === true;
  const cmd = computeFlight(
    {
      ...state,
      onGround: false,
      sprinting: state.sprinting || forwardInput,
      boostScale: superSpeed ? 1 : (CONFIG.jetpack.singleScale ?? 0.5),
    },
    CONFIG,
  );
  // Liquid is thick: give the thruster extra lift so you can actually climb out.
  if (state.inLiquid && state.jumping) cmd.vertical = Math.max(cmd.vertical, CONFIG.liquidLift);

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
    applyEffectFlight(player, { ...state, onGround: grounded }, cmd, l);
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
  // Boost gets a stream every other tick, hover every fourth: halves the
  // particle budget on a 20 Hz loop.
  const emitFx = thrusting && (cmd.mode === MODE.BOOST ? fxTick % 2 === 0 : fxTick % 4 === 0);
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
  if (CONFIG.debugModeChanges && r.mode !== cmd.mode) {
    try {
      console.log(`[jetpack] ${player.name} ${r.mode}->${cmd.mode} ${debugInfo(player)}`);
    } catch {
      /* ignore */
    }
  }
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
    l.anchorY = null;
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
    l.anchorY = null;
    clear(player, "slow_falling");
    // Constant amplifier for the whole climb: a steady rise, not a jolt.
    effect(player, "levitation", 20, fb.climbAmp);
    return;
  }

  if (diving) {
    l.anchorY = null;
    clear(player, "levitation");
    clear(player, "slow_falling");
    return;
  }

  // Level flight / boost: levitation off, cushion on, no altitude lock. Boost
  // is deliberate travel and has to be able to follow the terrain.
  clear(player, "levitation");
  if (l.sfCd === 0) {
    effect(player, "slow_falling", fb.slowFallTicks, 0);
    l.sfCd = fb.refreshTicks;
  }

  // HOVER ONLY: do nothing except stay in place. The slow_falling above keeps
  // the fall rate microscopic, and this snaps Y back onto the anchor every
  // tick. Because the correction is ~0.03 blocks the eye cannot see it, so the
  // world stays put - unlike the old duty-cycled levitation, which moved the
  // camera 20 times a second.
  if (cmd.mode === MODE.HOVER && CONFIG.hover.holdY) {
    if (l.anchorY === null) l.anchorY = state.y;
    lockAltitude(player, l.anchorY, CONFIG.hover.holdEpsilon);
  } else {
    l.anchorY = null;
  }
}
