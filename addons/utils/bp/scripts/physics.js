// Pure flight + tether math. No Minecraft imports on purpose: this module is
// unit tested in Node (see tests/run.mjs) and only reads plain numbers.

export const MODE = {
  OFF: "OFF", // engine disabled by the player
  IDLE: "IDLE", // grounded, no thrust, refuelling
  HOVER: "HOVER", // airborne, not sprinting: cushioned descent
  BOOST: "BOOST", // sprinting: fast push along the look direction
  DRY: "DRY", // out of fuel
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Minecraft gravity is ~0.08 blocks/tick^2. Feeding that forward stops the
// controller from settling into a permanent slow sink.
const GRAVITY_PER_TICK = 0.08;

export function computeFlight(state, cfg) {
  const none = { mode: MODE.OFF, vertical: 0, horizontal: { x: 0, z: 0 }, fuelDelta: 0, throttle: 0 };
  const v = state.v ?? { x: 0, y: 0, z: 0 };
  const view = state.view ?? { x: 0, y: 0, z: 1 };
  const horizontalSpeed = Math.hypot(v.x, v.z);
  const unlimitedFuel = cfg.fuel.infinite === true;

  // 1. Creative flight / elytra take priority - never fight the vanilla controller.
  if (state.gliding || state.creativeFlying) return { ...none, mode: MODE.OFF };

  // 2. Sneak = engine cut. Useful for building and for dropping out of the sky.
  if (state.sneaking) {
    return { ...none, mode: MODE.IDLE, fuelDelta: state.onGround ? cfg.fuel.regen : 0 };
  }

  // 3. Out of fuel: fall, refuel only on the ground (skipped when infinite).
  if (!unlimitedFuel && state.fuel <= 0) {
    return { ...none, mode: MODE.DRY, fuelDelta: state.onGround ? cfg.fuel.regen : 0 };
  }

  // 4. Walk normally: no assist while grounded and not sprinting or jumping.
  //    Jump is allowed through so the pack can lift off from a standstill.
  if (state.onGround && !state.sprinting && !state.jumping) {
    return { ...none, mode: MODE.IDLE, fuelDelta: cfg.fuel.regen };
  }

  // On the ground you must be moving (or looking up to take off) before the
  // pack engages, so idling with sprint held does not fire the thrusters.
  const wantsBoost = state.sprinting && (!state.onGround || horizontalSpeed > 0.06 || view.y > 0.1);

  if (!wantsBoost) {
    // HOLD: keep the altitude you are at. Horizontal speed is never added here,
    // so walking still feels vanilla. Jump is the only vertical input (it
    // rises); nothing else lifts or drops the player.
    const hp = cfg.hover;
    const target = state.jumping ? (hp.jumpRise ?? 0.3) : hp.sinkRate;
    const errY = target - v.y;
    // Gravity feed-forward. It has to be there EVERY tick while airborne, not
    // only when already falling: gating it creates a limit cycle - gravity wins
    // one tick (v.y = -0.08), the servo over-corrects the next, and the camera
    // rides that 20 Hz up/down ripple. With a constant +gravity term the net
    // force is ~0 at v.y = 0, so the altitude is dead still.
    const falling = v.y < -0.05;
    const feed =
      cfg.hover.gravityFeedForward === false
        ? falling
          ? GRAVITY_PER_TICK * cfg.tickInterval
          : 0
        : GRAVITY_PER_TICK * cfg.tickInterval;
    const vertical = clamp(errY * hp.gain + feed, -hp.maxImpulse, hp.maxImpulse);
    return {
      mode: MODE.HOVER,
      vertical: Math.abs(vertical) < 0.01 ? 0 : vertical,
      horizontal: { x: 0, z: 0 },
      fuelDelta: unlimitedFuel ? 0 : -cfg.fuel.hoverDrain,
      throttle: 0.45,
    };
  }

  // BOOST: aim the velocity at the look direction, full 3D, so looking up
  // climbs fast, looking down dives fast and looking level runs flat out.
  const bp = cfg.boost;
  // Thumbstick forward = single speed (0.5x); sprint = double speed (1x).
  const scale = state.boostScale ?? 1;
  const speed = bp.speed * scale;
  const desired = {
    x: view.x * speed,
    y: clamp(view.y * speed, -bp.maxSink * scale, bp.maxClimb * scale),
    z: view.z * speed,
  };

  if (state.jumping) {
    // Jump button = vertical override, always upward.
    desired.y = clamp(Math.max(view.y * bp.speed, 0) + bp.jumpKick, 0, bp.maxClimb);
  } else if (view.y <= 0.05 && v.y < desired.y - bp.diveGrace) {
    // Already dropping fast with a level-ish view: do not brake. Sprint keeps
    // the dive fast, which is the point of "fall is fast when sprinting".
    desired.y = v.y;
  }

  const ex = desired.x - v.x;
  const ez = desired.z - v.z;
  const ey = desired.y - v.y;
  const gain = bp.gain;

  const maxH = bp.maxImpulseH * scale;
  let hx = clamp(ex * gain, -maxH, maxH);
  let hz = clamp(ez * gain, -maxH, maxH);
  const hm = Math.hypot(hx, hz);
  if (hm > maxH) {
    hx = (hx / hm) * maxH;
    hz = (hz / hm) * maxH;
  }

  let vertical = clamp(ey * gain, -bp.maxImpulseY, bp.maxImpulseY);
  if (desired.y > -0.05) {
    vertical = clamp(vertical + GRAVITY_PER_TICK * cfg.tickInterval, -bp.maxImpulseY, bp.maxImpulseY);
  }

  // Sprinting on the ground is a ground dash, not a takeoff: only the jump
  // button or looking up lifts you off, so running with the pack stays usable.
  if (state.onGround && !state.jumping && view.y <= 0.1) vertical = 0;

  return {
    mode: MODE.BOOST,
    vertical: Math.abs(vertical) < 0.01 ? 0 : vertical,
    horizontal: { x: Math.abs(hx) < 0.01 ? 0 : hx, z: Math.abs(hz) < 0.01 ? 0 : hz },
    fuelDelta: unlimitedFuel ? 0 : -cfg.fuel.boostDrain,
    throttle: 1,
  };
}

// Fuel bookkeeping with a reboot threshold so a dry tank doesn't stutter.
export function applyFuel(fuel, delta, cfg) {
  return clamp(fuel + delta, 0, cfg.fuel.max);
}

// Where the towed mob should sit: behind the player, lifted off the ground.
export function tetherAnchor(playerLocation, view, cfg) {
  let fx = view.x;
  let fz = view.z;
  const flat = Math.hypot(fx, fz);
  if (flat < 0.15) {
    // Looking almost straight up/down: fall back to a stable direction.
    fx = 0;
    fz = 1;
  } else {
    fx /= flat;
    fz /= flat;
  }
  return {
    x: playerLocation.x - fx * cfg.tether.distance,
    y: playerLocation.y + cfg.tether.height,
    z: playerLocation.z - fz * cfg.tether.distance,
  };
}

export function tetherDecision(playerLocation, view, mobLocation, cfg) {
  const anchor = tetherAnchor(playerLocation, view, cfg);
  const distance = Math.hypot(mobLocation.x - anchor.x, mobLocation.y - anchor.y, mobLocation.z - anchor.z);
  const leash = Math.hypot(
    mobLocation.x - playerLocation.x,
    mobLocation.y - playerLocation.y,
    mobLocation.z - playerLocation.z,
  );
  return {
    anchor,
    distance,
    leash,
    shouldMove: distance > cfg.tether.moveThreshold,
    shouldRelease: leash > cfg.tether.releaseDistance,
  };
}
