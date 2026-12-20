// Every tunable value in the addon lives here so it can be tweaked without
// touching the gameplay code.
export const CONFIG = {
  // 1 tick = 20 Hz control loop.
  tickInterval: 1,

  fuel: {
    // Set infinite: true for unlimited flight (the gauge shows INF). Switch to
    // false to enable the tank below.
    infinite: true,
    max: 100,
    hoverDrain: 0.03, // 20 Hz loop: 0.6 fuel/second
    boostDrain: 0.14, // 2.8 fuel/second -> ~35 s of boost
    regen: 0.4, // 8 fuel/second while standing on the ground
  },

  hover: {
    // Blocks per tick we aim for while airborne without sprinting. Small and
    // negative = a gentle float-down, not a hard lock and not a freefall.
    sinkRate: -0.06,
    gain: 0.9,
    maxImpulse: 0.65,
  },

  boost: {
    speed: 1.35, // blocks per tick ~= 27 blocks/second (vanilla sprint is ~0.28)
    jumpKick: 0.55,
    maxClimb: 1.45,
    maxSink: 1.35,
    gain: 0.55,
    maxImpulseH: 1.35,
    maxImpulseY: 0.95,
    diveGrace: 0.35, // already falling faster than this? never brake it
  },

  /**
   * HOW FLIGHT IS DELIVERED
   *
   * Primary path: a velocity servo. Every tick we compute the small nudge
   * needed to reach the wanted velocity and send it as one knockback impulse.
   * Physics stays client-side, so it accelerates smoothly and collides
   * normally - this is the version that felt good.
   *
   * Secondary path: on a dedicated server a guest's device owns its position,
   * so impulses can be ignored. Those players get status effects instead. The
   * one hard rule for that path: keep ONE effect continuously refreshed and
   * never add/remove it on a duty cycle. Pulsing levitation on and off was what
   * made the world look like it shifted a few pixels 20 times a second.
   */
  remote: {
    // "auto" watches who ignores the impulses and flips just those players.
    // "always" forces effects for everyone, "never" forces impulses.
    force: "auto",
    detectAfterTicks: 12, // hover this long before judging
    detectSinkRate: -0.7, // falling faster than this = impulses are not landing
  },

  /**
   * Effect fallback. Steady state only: whatever regime the player is in, one
   * effect stays applied for the whole regime, so nothing snaps.
   */
  fallback: {
    climbAmp: 2, // levitation amplifier while looking up / holding jump
    speedAmp: 3, // speed amplifier while sprinting (~+60% walk speed)
    slowFallTicks: 60, // slow_falling duration while gliding/hovering
    refreshTicks: 40, // re-apply interval for the steady effects
  },

  // Aether Omnitool: 5x5 face mining, whole-tree felling, one-hit dig speed on
  // every block (the speed itself comes from the item JSON's digger component).
  tool: {
    areaSize: 5, // 5x5 face, oriented by where you are looking
    maxBlocks: 64, // hard cap on blocks removed by one swing
    fellTrees: true, // logs trigger a whole-tree fell instead of the 5x5
    durabilityPerBlock: 1, // durability cost of each extra block
    treeLimits: {
      maxLogs: 400, // stop after this many logs (giant custom trees)
      maxLeaves: 900, // canopy cap, so a leaf maze cannot run away
      stripLeaves: true, // fell the canopy too, not just the trunk
    },
  },

  tether: {
    distance: 2.6, // how far behind the player the mob is towed
    height: 1.1,
    moveThreshold: 3.2, // only teleport when it drifts this far
    releaseDistance: 48,
    particleInterval: 2,
  },
};

export const IDS = {
  item: "jetpack:jetpack",
  omnitool: "utilities:omnitool",
  thrusterParticle: "jetpack:thruster",
  boostParticle: "jetpack:boost",
  tetherParticle: "jetpack:tether",
  fuelProp: "jp_fuel",
  tetherProp: "jp_tether",
  ownerProp: "jp_owner",
  seenProp: "jp_seen",
};
