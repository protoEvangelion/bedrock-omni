// Minimal fake of @minecraft/server, just enough surface for the addon.
// The loader (mock-loader.mjs) redirects the import so the real scripts run
// unmodified in Node.
const signals = new Map();
const handlers = (name) => {
  if (!signals.has(name)) signals.set(name, []);
  return signals.get(name);
};

export const state = {
  players: [],
  entities: [],
  particles: [],
  sounds: [],
  effects: [],
  actionBars: [],
  messages: [],
  knockbacks: [],
  teleports: [],
  tick: 0,
  interval: undefined,
  intervalTicks: 2,
  intervals: [],
};

export function emit(name, event) {
  for (const cb of handlers(name)) cb(event);
}

export function reset() {
  state.players.length = 0;
  state.entities.length = 0;
  state.particles.length = 0;
  state.sounds.length = 0;
  state.effects.length = 0;
  state.actionBars.length = 0;
  state.messages.length = 0;
  state.knockbacks.length = 0;
  state.teleports.length = 0;
  state.tick = 0;
}

export class BlockPermutation {
  constructor(id) { this.id = id; }
  static resolve(id) { return new BlockPermutation(id); }
}

export const EquipmentSlot = {
  Head: "Head",
  Chest: "Chest",
  Legs: "Legs",
  Feet: "Feet",
  Mainhand: "Mainhand",
  Offhand: "Offhand",
};

export const EntityDamageCause = {
  fall: "fall",
  entityAttack: "entityAttack",
  suicide: "suicide",
};

/** Just enough ItemStack for the legacy-id migration and durability bookkeeping. */
export class EnchantmentType {
  constructor(id) {
    this.id = id;
    this.maxLevel = 5;
  }
}

export const EnchantmentTypes = {
  get: (id) => (id ? new EnchantmentType(String(id)) : undefined),
  getAll: () => [],
};

export class ItemStack {
  constructor(typeId, amount = 1) {
    this.typeId = typeId;
    this.amount = amount;
    this.durability = { damage: 0, maxDurability: 32000 };
    this.nameTag = undefined;
    this._ench = [];
  }

  getLore() {
    return [];
  }

  setLore() {}

  getComponent(id) {
    if (id === "minecraft:durability") return this.durability;
    if (id === "minecraft:enchantable") {
      const st = this;
      return {
        getEnchantments: () => st._ench.map((e) => ({ type: new EnchantmentType(e.id), level: e.level })),
        addEnchantment: (e) => {
          const eid = typeof e.type === "string" ? e.type : e.type?.id;
          const ex = st._ench.find((x) => x.id === eid);
          if (ex) ex.level = e.level;
          else if (eid) st._ench.push({ id: eid, level: e.level });
        },
        addEnchantments: (list) => (list ?? []).forEach((e) => st.getComponent("minecraft:enchantable").addEnchantment(e)),
      };
    }
    return undefined;
  }
}

function makeDimension(id) {
  return {
    id,
    spawnParticle: (name, loc) => state.particles.push({ name, loc: { ...loc } }),
    playSound: (name) => state.sounds.push({ id: name, options: {} }),
    getBlock: () => undefined,
    getEntities: () => [],
    runCommand: () => ({ successCount: 1 }),
  };
}

export class MockPlayer {
  constructor(options = {}) {
    this.id = options.id ?? `player-${Math.random().toString(36).slice(2, 10)}`;
    this.name = options.name ?? "Tester";
    this.typeId = "minecraft:player";
    this.location = { x: 0, y: options.y ?? 100, z: 0 };
    this.velocity = { x: 0, y: 0, z: 0 };
    this.rotation = { x: 0, y: 0 }; // pitch (positive = down), yaw degrees
    this.isSprinting = false;
    this.isJumping = false;
    this.isSneaking = false;
    this.isGliding = false;
    this.isFlying = false;
    this.isOnGround = false;
    this.props = new Map();
    this.equipment = new Map();
    this.effects = new Map();
    this.levitation = 0;
    this.slowFalling = false;
    this.ignoreKnockback = false;
    this.dimension = makeDimension("minecraft:overworld");
    this.onScreenDisplay = {
      setActionBar: (text) => state.actionBars.push(text),
      setTitle: () => {},
    };
  }

  equipJetpack() {
    this.equipment.set(EquipmentSlot.Chest, { typeId: "utils:jetpack", amount: 1 });
  }

  getComponent(id) {
    if (id !== "minecraft:equippable") return undefined;
    return {
      getEquipment: (slot) => this.equipment.get(slot),
      setEquipment: (slot, item) => this.equipment.set(slot, item),
    };
  }

  getVelocity() {
    return { ...this.velocity };
  }

  getHeadLocation() {
    return { x: this.location.x, y: this.location.y + 1.62, z: this.location.z };
  }

  getEntitiesFromViewDirection() {
    return [];
  }

  getBlockFromViewDirection() {
    return undefined;
  }

  getGameMode() {
    return "survival";
  }

  get inputInfo() {
    return { getMovementVector: () => this.moveVector ?? { x: 0, y: 0 } };
  }

  getRotation() {
    return { ...this.rotation };
  }

  getViewDirection() {
    const pitch = (this.rotation.x * Math.PI) / 180;
    const yaw = (this.rotation.y * Math.PI) / 180;
    return {
      x: -Math.sin(yaw) * Math.cos(pitch),
      y: -Math.sin(pitch),
      z: Math.cos(yaw) * Math.cos(pitch),
    };
  }

  setLook(yawDeg, pitchDeg) {
    this.rotation.y = yawDeg;
    this.rotation.x = pitchDeg;
  }

  applyKnockback(horizontal, vertical) {
    if (!horizontal || typeof horizontal.x !== "number") {
      throw new Error("applyKnockback expects a VectorXZ object");
    }
    state.knockbacks.push({ id: this.id, horizontal: { ...horizontal }, vertical });
    // A remote client owns its own movement: the impulse is simply ignored,
    // which is what happens on a real console guest.
    if (this.ignoreKnockback) return;
    this.velocity.x += horizontal.x;
    this.velocity.z += horizontal.z;
    this.velocity.y += vertical;
  }

  addEffect(effectType, duration, options = {}) {
    const id = typeof effectType === "string" ? effectType : effectType?.id;
    state.effects.push({ id, duration, amplifier: options.amplifier ?? 0, entity: this.id });
    this.effects.set(id, { duration, amplifier: options.amplifier ?? 0 });
    // levitation / slow_falling change how the body moves next ticks
    this.applyEffectPhysics();
    return { type: { id }, duration, amplifier: options.amplifier ?? 0 };
  }

  removeEffect(effectType) {
    const id = typeof effectType === "string" ? effectType : effectType?.id;
    const had = this.effects.delete(id);
    this.applyEffectPhysics();
    return had;
  }

  getEffect(effectType) {
    const id = typeof effectType === "string" ? effectType : effectType?.id;
    return this.effects.get(id);
  }

  applyEffectPhysics() {
    // Mirrors vanilla: levitation adds upward velocity, slow_falling caps descent.
    this.levitation = this.effects.has("levitation")
      ? 0.05 * ((this.effects.get("levitation").amplifier ?? 0) + 1)
      : 0;
    this.slowFalling = this.effects.has("slow_falling");
  }

  playSound(id, options) {
    state.sounds.push({ id, options });
  }

  getDynamicProperty(key) {
    return this.props.get(key);
  }

  setDynamicProperty(key, value) {
    if (value === undefined) this.props.delete(key);
    else this.props.set(key, value);
  }

  sendMessage(text) {
    state.messages.push(text);
  }
}

export class MockMob {
  constructor(typeId, location, options = {}) {
    this.id = options.id ?? `mob-${Math.random().toString(36).slice(2, 10)}`;
    this.typeId = typeId;
    this.nameTag = options.nameTag ?? "";
    this.location = { ...location };
    this.velocity = { x: 0, y: 0, z: 0 };
    this.isValid = true;
    this.props = new Map();
    this.dimension = makeDimension("minecraft:overworld");
  }

  getComponent(id) {
    if (id === "minecraft:health") return { currentValue: 20, effectiveMax: 20 };
    return undefined;
  }

  teleport(location, options) {
    this.location = { ...location };
    state.teleports.push({ id: this.id, location: { ...location }, options });
  }

  getDynamicProperty(key) {
    return this.props.get(key);
  }

  setDynamicProperty(key, value) {
    if (value === undefined) this.props.delete(key);
    else this.props.set(key, value);
  }
}

export const world = {
  getDimension: (id) => makeDimension(id),
  getAllPlayers: () => state.players,
  getEntity: (id) => [...state.players, ...state.entities].find((e) => e.id === id),
  sendMessage: () => {},
  beforeEvents: {
    entityHurt: { subscribe: (cb) => (handlers("before:entityHurt").push(cb), cb), unsubscribe() {} },
    playerBreakBlock: {
      subscribe: (cb) => (handlers("before:playerBreakBlock").push(cb), cb),
      unsubscribe() {},
    },
    playerInteractWithEntity: { subscribe: (cb) => (handlers("before:playerInteractWithEntity").push(cb), cb), unsubscribe() {} },
    playerInteractWithBlock: { subscribe: (cb) => (handlers("before:playerInteractWithBlock").push(cb), cb), unsubscribe() {} },
    entityItemPickup: {
      subscribe: (cb) => (handlers("before:entityItemPickup").push(cb), cb),
      unsubscribe() {},
    },
  },
  afterEvents: {
    entityHitEntity: { subscribe: (cb) => (handlers("after:entityHitEntity").push(cb), cb), unsubscribe() {} },
    entityDie: { subscribe: (cb) => (handlers("after:entityDie").push(cb), cb), unsubscribe() {} },
    playerLeave: { subscribe: (cb) => (handlers("after:playerLeave").push(cb), cb), unsubscribe() {} },
    playerSpawn: { subscribe: (cb) => (handlers("after:playerSpawn").push(cb), cb), unsubscribe() {} },
    itemUse: { subscribe: (cb) => (handlers("after:itemUse").push(cb), cb), unsubscribe() {} },
    playerBreakBlock: { subscribe: (cb) => (handlers("after:playerBreakBlock").push(cb), cb), unsubscribe() {} },
    playerInteractWithBlock: {
      subscribe: (cb) => (handlers("after:playerInteractWithBlock").push(cb), cb),
      unsubscribe() {},
    },
    playerPlaceBlock: { subscribe: (cb) => (handlers("after:playerPlaceBlock").push(cb), cb), unsubscribe() {} },
    entityHitBlock: { subscribe: (cb) => (handlers("after:entityHitBlock").push(cb), cb), unsubscribe() {} },
    entitySpawn: { subscribe: (cb) => (handlers("after:entitySpawn").push(cb), cb), unsubscribe() {} },
    playerInteractWithEntity: {
      subscribe: (cb) => (handlers("after:playerInteractWithEntity").push(cb), cb),
      unsubscribe() {},
    },
  },
};

export const system = {
  currentTick: 0,
  runInterval: (cb, ticks) => {
    // The real API allows many intervals, and both the flight loop and the gun
    // burst clock register one, so keep them all.
    state.intervals.push({ cb, ticks: ticks ?? 1 });
    state.interval = cb;
    state.intervalTicks = ticks ?? 1;
    return state.intervals.length;
  },
  run: (cb) => {
    cb();
    return 1;
  },
  runTimeout: () => 1,
  clearRun: () => {},
  afterEvents: {
    scriptEventReceive: {
      subscribe: (cb) => (handlers("after:scriptEvent").push(cb), cb),
      unsubscribe() {},
    },
  },
};

// --- tiny physics sandbox ---------------------------------------------------
export function advance(ticks) {
  for (let i = 0; i < ticks; i++) {
    state.tick++;
    system.currentTick = state.tick;
    for (const { cb, ticks: every } of state.intervals) {
      if (state.tick % every === 0) cb();
    }
    for (const player of state.players) {
      player.velocity.x *= 0.91;
      player.velocity.z *= 0.91;
      player.velocity.y = Math.max(-3.9, (player.velocity.y - 0.08) * 0.98);
      if (player.levitation > 0) player.velocity.y = Math.min(3.0, player.velocity.y + player.levitation);
      if (player.slowFalling && player.velocity.y < -0.2) player.velocity.y = -0.2;
      player.location.x += player.velocity.x;
      player.location.y += player.velocity.y;
      player.location.z += player.velocity.z;
      if (player.location.y <= 0) {
        player.location.y = 0;
        player.velocity.y = 0;
        player.isOnGround = true;
      } else {
        player.isOnGround = false;
      }
    }
  }
}
