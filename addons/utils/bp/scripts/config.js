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

  // Double-tap jump arms the pack; while armed: jump = thruster, release = hold,
  // sprint = super speed, sneak = drop, ground = disarmed.
  jetpack: {
    doubleTapTicks: 8, // two jump presses within this window arm the pack
    singleScale: 0.35, // normal flight = 35% of boost.speed; full stick = 100%
  },

  // Extra upward impulse per tick when thrusting while inside a liquid.
  liquidLift: 0.8,

  hover: {
    // Blocks per tick we aim for while airborne without sprinting or jumping.
    // 0 = hold the altitude you are at.
    sinkRate: 0,
    // Upward speed while jump is held (blocks per tick, 0.3 = 6 blocks/second).
    jumpRise: 0.3,
    gain: 0.9,
    maxImpulse: 0.65,

    // Altitude lock. When it lands on the impulse path the servo holds Y. On
    // the effect path (dedicated server: every player is a remote client) the
    // client owns its position, so the only authoritative way to pin Y is a
    // teleport. Paired with one continuous slow_falling the per-tick correction
    // is ~0.03 blocks, i.e. sub-pixel - no visible movement at all.
    holdY: true,
    holdEpsilon: 0.02, // skip the teleport when drift is smaller than this

    // isOnGround flickers false for a tick on stairs, slabs and sprint steps.
    // One false tick is enough to engage the hover servo and lift a walking
    // player a few pixels, which reads as "the pack hovers me on the ground".
    // Stay treated-as-grounded for this many ticks after the last real contact.
    groundLatchTicks: 3,

    // Standing still (or walking) on solid ground with no sprint and no jump
    // means no intent to fly: the engine is fully disarmed - no impulses, no
    // effects, no fuel drain, nothing that can lift the player. Sprinting or
    // jumping arms it on the same tick.
    disarmWhenGrounded: true,

    // Cancel gravity every tick instead of only while falling. Without this the
    // servo fights gravity in a one-tick-on/one-tick-off limit cycle, which is
    // what made blocks appear to shift up and down while hovering (and flying).
    gravityFeedForward: true,
  },

  boost: {
    speed: 5.4, // blocks per tick ~= 27 blocks/second (vanilla sprint is ~0.28)
    jumpKick: 0.55,
    maxClimb: 5.8,
    maxSink: 5.4,
    gain: 0.55,
    maxImpulseH: 5.4,
    maxImpulseY: 3.8,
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

  // Gilded Nether Helmet: fire resistance + piglins cannot hurt you.
  netherHelmet: {
    checkTicks: 5,
    durationTicks: 600,
    refreshBelowTicks: 400,
  },

  // Lava-Proof Boots: fire resistance while worn on the feet.
  lavaBoots: {
    checkTicks: 5,
    durationTicks: 600,
    refreshBelowTicks: 400,
    speedAmp: 4, // super speed while worn (Speed V)
    saturationTicks: 40, // keep hunger topped up so sprint is never locked out
    saturationAmp: 1,
    jumpBoostAmp: 1, // Jump Boost II -> ~2 block jump height
  },

  // Slide: jump while sprinting, press sneak in the air, then land.
  slide: {
    sprintMemoryTicks: 25, // sprint must have been held this recently
    slideTicks: 12, // how long the slide is held (constant speed, no pulsing)
    slideSpeed: 1.2, // blocks per tick held by the servo (~24 blocks/s)
    maxPerTick: 1.6, // cap on one tick's corrective push
    burstTicks: 30, // extra speed after the slide
    burstAmp: 3,
    cooldownTicks: 25,
  },

  // Miner's Lantern: night vision while it is in either hand.
  lantern: {
    checkTicks: 5, // how often hands are checked
    durationTicks: 600, // 30 s of night vision per refresh
    // Top up while plenty is left so the effect never reaches the "about to
    // expire" state that makes the HUD icon blink.
    refreshBelowTicks: 400,
  },

  // Builder's Tool
  builder: {
    previewTicks: 6, // live ghost refresh interval
    previewBlock: "utils:highlight", // custom non-colliding wireframe block
  },

  // Void Trash Can: container entity emptied on this interval.
  trashcan: {
    pollTicks: 5,
  },

  // Jellyfish Aquarium: a 5x5x5 glass water tank that is a random buff dispenser.
  aquarium: {
    size: 5,
    cooldownTicks: 60,
    effectDurationMin: 400, // 20 s
    effectDurationMax: 900, // 45 s
    effects: [
      "speed",
      "jump_boost",
      "regeneration",
      "absorption",
      "strength",
      "haste",
      "night_vision",
      "fire_resistance",
      "water_breathing",
      "resistance",
      "health_boost",
      "saturation",
      "slow_falling",
      "conduit_power",
    ],
  },

  // Action-bar HUD (JET [####] gauge). Set enabled:false to silence it.
  hud: {
    enabled: false,
  },

  // Chunk Minion: ticking area radius in chunks (1-4).
  chunkLoader: {
    radiusChunks: 2,
  },

  // Aether Rifle (formerly Machine Gun): hitscan single shot per trigger pull,
  // no ammo, durability per shot.
  gun: {
    damagePerRound: 100, // one-shot kill (50 hearts)
    roundsPerBurst: 1, // one trigger pull = one shot
    ticksBetweenRounds: 2,
    cooldownTicks: 6, // min gap between trigger pulls (0.3 s rifle cadence)
    range: 48,
    knockback: 0.12, // reduced punch
    durabilityPerRound: 1,
  },

  // Aether Omnitool: 5x5 face mining, whole-tree felling, one-hit dig speed on
  // every block (the speed itself comes from the item JSON's digger component).
  tool: {
    // Road tool: one click lays a flat strip. Width is centred on the player,
    // length runs from the player along the nearest horizontal axis. Height 5 =
    // 1 bed layer + 1 paved surface + 3 layers cleared above, all centred on
    // the block the player stands on.
    // One hit cuts 5 wide x 50 long x 1 tall at the Y of the block you hit:
    // 2 blocks left of you, your column, 2 right, running forward along the
    // nearest horizontal axis. pave:false leaves level ground (air); set it to
    // true to lay paveBlock instead.
    road: {
      length: 50,
      width: 5,
      durabilityPerUse: 1,
      pave: false,
      paveBlock: "minecraft:smooth_stone",
    },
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

  // Log every flight mode change with the full input state. Turn off once the
  // controller feels right; it is one line per transition, not per tick.
  debugModeChanges: false,

  tether: {
    distance: 2.6, // how far behind the player the mob is towed
    height: 1.1,
    moveThreshold: 3.2, // only teleport when it drifts this far
    releaseDistance: 48,
    particleInterval: 2,
  },
};

export const IDS = {
  item: "utils:jetpack",
  omnitool: "utils:omnitool",
  roadTool: "utils:roadtool",
  voidChest: "utils:voidchest",
  // Items made before the utils: rename still fly, and get migrated on spawn.
  legacyItem: "jetpack:jetpack",
  gun: "utils:machinegun",
  lantern: "utils:minerslantern",
  lavaBoots: "utils:lavaboots",
  netherHelmet: "utils:netherhelmet",
  goldenDandelion: "utils:goldendandelion",
  tractorTool: "utils:tractortool",
  chunkLoader: "utils:chunkloader",
  box: "utils:box",
  backpack: "utils:backpack",
  aquarium: "utils:aquarium",
  buildTool: "utils:buildtool",
  trashcanItem: "utils:trashcan",
  trashcanEntity: "utils:trashcan",
  // Per-player on/off switch for the whole engine.
  onProp: "jp_on",
  thrusterParticle: "jetpack:thruster",
  boostParticle: "jetpack:boost",
  tetherParticle: "jetpack:tether",
  fuelProp: "jp_fuel",
  tetherProp: "jp_tether",
  ownerProp: "jp_owner",
  seenProp: "jp_seen",
};
