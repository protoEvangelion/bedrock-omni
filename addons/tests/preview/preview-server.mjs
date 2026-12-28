// Preview harness mock of @minecraft/server: small in-memory world with
// players, inventories, container entities, blocks and dynamic properties.
// Only the surface the addon scripts need for UI flows is implemented.

const signals = new Map();
export const handlers = (name) => {
  if (!signals.has(name)) signals.set(name, []);
  return signals.get(name);
};
export function emit(name, event) {
  for (const cb of handlers(name)) {
    try {
      cb(event);
    } catch (e) {
      state.errors.push(`${name}: ${e}`);
    }
  }
}

export const state = {
  players: [],
  entities: [],
  blocks: new Map(),
  messages: [],
  errors: [],
  tick: 0,
  particles: [],
  sounds: [],
};

export function resetWorld() {
  state.players.length = 0;
  state.entities.length = 0;
  state.blocks.clear();
  state.messages.length = 0;
  state.errors.length = 0;
  state.tick = 0;
  state.particles.length = 0;
  state.sounds.length = 0;
}

const nextId = (() => {
  let n = 100;
  return (p) => `${p}-${++n}`;
})();

export class ItemStack {
  constructor(typeId, amount = 1) {
    this.typeId = typeId;
    this.amount = Math.max(1, amount | 0);
    this.maxAmount = /_pickaxe|_sword|_axe|_shovel|_hoe|_helmet|_chestplate|_leggings|_boots|utils:/.test(
      typeId,
    )
      ? 1
      : 64;
    this.durability = { damage: 0, maxDurability: 32000 };
  }
  getComponent(id) {
    if (id === "minecraft:durability") return this.durability;
    return undefined;
  }
}

export class Container {
  constructor(size) {
    this.size = size;
    this.items = new Array(size).fill(undefined);
  }
  getItem(i) {
    return this.items[i];
  }
  setItem(i, item) {
    this.items[i] = item && item.amount > 0 ? item : undefined;
  }
  addItem(stack) {
    let left = stack.amount;
    const max = stack.maxAmount ?? 64;
    for (let i = 0; i < this.size && left > 0; i++) {
      const it = this.items[i];
      if (!it || it.typeId !== stack.typeId || it.amount >= max) continue;
      const add = Math.min(max - it.amount, left);
      it.amount += add;
      left -= add;
    }
    for (let i = 0; i < this.size && left > 0; i++) {
      if (this.items[i]) continue;
      const add = Math.min(max, left);
      this.items[i] = new ItemStack(stack.typeId, add);
      left -= add;
    }
    return left > 0 ? { amount: left } : undefined;
  }
}

export const EquipmentSlot = {
  Head: "Head",
  Chest: "Chest",
  Legs: "Legs",
  Feet: "Feet",
  Mainhand: "Mainhand",
  Offhand: "Offhand",
};

class Block {
  constructor(dim, location, typeId) {
    this.dimension = dim;
    this.location = { ...location };
    this.typeId = typeId;
    this.x = location.x;
    this.y = location.y;
    this.z = location.z;
  }
  setType(id) {
    state.blocks.set(`${this.location.x},${this.location.y},${this.location.z}`, id);
    this.typeId = id;
  }
}

function makeDimension(id) {
  const dim = {
    id,
    getBlock: (loc) => {
      const key = `${Math.floor(loc.x)},${Math.floor(loc.y)},${Math.floor(loc.z)}`;
      return new Block(
        dim,
        { x: Math.floor(loc.x), y: Math.floor(loc.y), z: Math.floor(loc.z) },
        state.blocks.get(key) ?? "minecraft:air",
      );
    },
    spawnEntity: (typeId, loc) => {
      const e = new MockEntity(typeId, loc, { dimension: dim });
      state.entities.push(e);
      return e;
    },
    getEntities: () => state.entities,
    spawnParticle: (name, loc) => state.particles.push({ name, loc }),
    playSound: (name) => state.sounds.push({ name }),
    runCommand: () => ({ successCount: 1 }),
  };
  return dim;
}

export class MockEntity {
  constructor(typeId, location, options = {}) {
    this.id = options.id ?? nextId("ent");
    this.typeId = typeId;
    this.location = { ...location };
    this.dimension = options.dimension ?? makeDimension("minecraft:overworld");
    this.isValid = true;
    this.nameTag = options.nameTag ?? "";
    this.props = new Map();
    this.inventory = new Container(typeId === "utils:boxstore" ? 27 : 9);
  }
  getComponent(id) {
    if (id === "minecraft:inventory") return { container: this.inventory };
    return undefined;
  }
  teleport(loc) {
    this.location = { ...loc };
  }
  remove() {
    this.isValid = false;
    const i = state.entities.indexOf(this);
    if (i >= 0) state.entities.splice(i, 1);
  }
  getDynamicProperty(k) {
    return this.props.get(k);
  }
  setDynamicProperty(k, v) {
    if (v === undefined) this.props.delete(k);
    else this.props.set(k, v);
  }
}

export class MockPlayer {
  constructor(options = {}) {
    this.id = options.id ?? nextId("player");
    this.name = options.name ?? "Player";
    this.typeId = "minecraft:player";
    this.location = { x: 0, y: 100, z: 0 };
    this.velocity = { x: 0, y: 0, z: 0 };
    this.rotation = { x: 0, y: 0 };
    this.isSneaking = false;
    this.isJumping = false;
    this.isSprinting = false;
    this.isFlying = false;
    this.isOnGround = true;
    this.isGliding = false;
    this.props = new Map();
    this.equipment = new Map();
    this.inventory = new Container(36);
    this.effects = new Map();
    this.dimension = makeDimension("minecraft:overworld");
    this.onScreenDisplay = { setActionBar: () => {}, setTitle: () => {} };
  }
  equip(slot, typeId, amount = 1) {
    this.equipment.set(slot, new ItemStack(typeId, amount));
  }
  getComponent(id) {
    if (id === "minecraft:equippable") {
      return {
        getEquipment: (slot) => this.equipment.get(slot),
        setEquipment: (slot, item) => {
          if (item === undefined || item === null) this.equipment.delete(slot);
          else this.equipment.set(slot, item);
        },
      };
    }
    if (id === "minecraft:inventory") return { container: this.inventory };
    return undefined;
  }
  getDynamicProperty(k) {
    return this.props.get(k);
  }
  setDynamicProperty(k, v) {
    if (v === undefined) this.props.delete(k);
    else this.props.set(k, v);
  }
  sendMessage(text) {
    state.messages.push({ player: this.name, text });
  }
  playSound() {}
  addEffect(id, duration, opts = {}) {
    const e = { duration, amplifier: opts.amplifier ?? 0 };
    this.effects.set(id, e);
    return { type: { id }, ...e };
  }
  getEffect(id) {
    return this.effects.get(id);
  }
  removeEffect(id) {
    return this.effects.delete(id);
  }
  getGameMode() {
    return "survival";
  }
  getViewDirection() {
    return { x: 0, y: 0, z: 1 };
  }
  getRotation() {
    return { ...this.rotation };
  }
  getHeadLocation() {
    return { x: this.location.x, y: this.location.y + 1.62, z: this.location.z };
  }
  getBlockFromViewDirection() {
    // a dirt block 2 in front of the player for placement / interact tests
    const b = this.dimension.getBlock({ x: 0, y: 99, z: 2 });
    return { block: b, face: "north", faceLocation: { x: 0.5, y: 0.5, z: 0.5 } };
  }
  getEntitiesFromViewDirection() {
    return [];
  }
  getVelocity() {
    return { ...this.velocity };
  }
  applyKnockback() {}
  get inputInfo() {
    return { getMovementVector: () => ({ x: 0, y: 0 }) };
  }
}

export const world = {
  getDimension: (id) => makeDimension(id),
  getAllPlayers: () => state.players,
  getEntity: (id) => [...state.players, ...state.entities].find((e) => e.id === id),
  sendMessage: () => {},
  beforeEvents: {
    entityHurt: { subscribe: (cb) => (handlers("before:entityHurt").push(cb), cb), unsubscribe() {} },
    playerBreakBlock: { subscribe: (cb) => (handlers("before:playerBreakBlock").push(cb), cb), unsubscribe() {} },
    entityItemPickup: { subscribe: (cb) => (handlers("before:entityItemPickup").push(cb), cb), unsubscribe() {} },
    playerInteractWithEntity: {
      subscribe: (cb) => (handlers("before:playerInteractWithEntity").push(cb), cb),
      unsubscribe() {},
    },
    playerInteractWithBlock: {
      subscribe: (cb) => (handlers("before:playerInteractWithBlock").push(cb), cb),
      unsubscribe() {},
    },
  },
  afterEvents: {
    entityHitEntity: { subscribe: (cb) => (handlers("after:entityHitEntity").push(cb), cb), unsubscribe() {} },
    entityHitBlock: { subscribe: (cb) => (handlers("after:entityHitBlock").push(cb), cb), unsubscribe() {} },
    entityDie: { subscribe: (cb) => (handlers("after:entityDie").push(cb), cb), unsubscribe() {} },
    playerLeave: { subscribe: (cb) => (handlers("after:playerLeave").push(cb), cb), unsubscribe() {} },
    playerSpawn: { subscribe: (cb) => (handlers("after:playerSpawn").push(cb), cb), unsubscribe() {} },
    itemUse: { subscribe: (cb) => (handlers("after:itemUse").push(cb), cb), unsubscribe() {} },
    playerBreakBlock: { subscribe: (cb) => (handlers("after:playerBreakBlock").push(cb), cb), unsubscribe() {} },
    playerInteractWithBlock: {
      subscribe: (cb) => (handlers("after:playerInteractWithBlock").push(cb), cb),
      unsubscribe() {},
    },
    playerInteractWithEntity: {
      subscribe: (cb) => (handlers("after:playerInteractWithEntity").push(cb), cb),
      unsubscribe() {},
    },
    playerStartBreakingBlock: {
      subscribe: (cb) => (handlers("after:playerStartBreakingBlock").push(cb), cb),
      unsubscribe() {},
    },
  },
};

export const system = {
  currentTick: 0,
  run: (cb) => {
    cb();
    return 1;
  },
  runTimeout: (cb) => {
    cb();
    return 1;
  },
  runInterval: () => 1,
  afterEvents: {
    scriptEventReceive: {
      subscribe: (cb) => (handlers("after:scriptEvent").push(cb), cb),
      unsubscribe() {},
    },
  },
};

export function fireScriptEvent(id, message = "", initiator) {
  emit("after:scriptEvent", { id, message, initiator });
}
