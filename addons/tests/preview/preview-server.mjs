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

export const InputButton = { Jump: "Jump", Sneak: "Sneak" };
export const ButtonState = { Pressed: "Pressed", Released: "Released" };

export class ItemStack {
  constructor(typeId, amount = 1) {
    this.typeId = typeId;
    this.amount = Math.max(1, amount | 0);
    this.maxAmount = /_pickaxe|_sword|_axe|_shovel|_hoe|_helmet|_chestplate|_leggings|_boots|utils:/.test(
      typeId,
    )
      ? 1
      : 64;
    this.durability = {
      damage: 0,
      maxDurability: /_pickaxe|_sword|_axe|_shovel|_hoe|_helmet|_chestplate|_leggings|_boots/.test(typeId) ? 1561 : 32000,
    };
    this.nameTag = undefined;
    this._lore = [];
    this._ench = [];
  }
  getLore() {
    return [...this._lore];
  }
  setLore(list) {
    this._lore = Array.isArray(list) ? list.map(String) : [];
  }
  getComponent(id) {
    if (id === "minecraft:durability") return this.durability;
    if (id === "minecraft:enchantable") {
      const st = this;
      return {
        getEnchantments: () => st._ench.map((e) => ({ type: new EnchantmentType(e.id), level: e.level })),
        addEnchantment: (e) => {
          const eid = typeof e.type === "string" ? e.type : e.type?.id;
          if (!eid) return;
          const ex = st._ench.find((x) => x.id === eid);
          if (ex) ex.level = e.level;
          else st._ench.push({ id: eid, level: e.level });
        },
        addEnchantments: (list) => (list ?? []).forEach((e) => st.getComponent("minecraft:enchantable").addEnchantment(e)),
        getEnchantment: (t) => {
          const eid = typeof t === "string" ? t : t?.id;
          return st._ench.find((x) => x.id === eid);
        },
      };
    }
    return undefined;
  }
}

/** Copy an ItemStack (type, amount, metadata) - used when containers split stacks. */
export function cloneStack(src, amount) {
  const out = new ItemStack(src.typeId, amount ?? src.amount);
  if (src.nameTag !== undefined) out.nameTag = src.nameTag;
  if (src._lore?.length) out._lore = [...src._lore];
  if (src._ench?.length) out._ench = src._ench.map((e) => ({ ...e }));
  if (src.durability && out.durability) out.durability.damage = src.durability.damage;
  return out;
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
      // metadata-bearing stacks only merge with identical ones
      if (it.nameTag !== stack.nameTag) continue;
      if ((it._ench?.length ?? 0) !== (stack._ench?.length ?? 0)) continue;
      if ((it._lore?.length ?? 0) !== (stack._lore?.length ?? 0)) continue;
      if ((it.durability?.damage ?? 0) !== (stack.durability?.damage ?? 0)) continue;
      const add = Math.min(max - it.amount, left);
      it.amount += add;
      left -= add;
    }
    for (let i = 0; i < this.size && left > 0; i++) {
      if (this.items[i]) continue;
      const add = Math.min(max, left);
      this.items[i] = cloneStack(stack, add);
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

// ---------------------------------------------------------------- rays
// Bedrock rotation {x: pitch (deg, +90 looks straight down), y: yaw (deg,
// 0 = +Z south, 90 = -X west)} -> unit view vector in world space.
export function rotToDir(rot) {
  const yaw = ((rot?.y ?? 0) * Math.PI) / 180;
  const pitch = ((rot?.x ?? 0) * Math.PI) / 180;
  return {
    x: -Math.sin(yaw) * Math.cos(pitch),
    y: -Math.sin(pitch),
    z: Math.cos(yaw) * Math.cos(pitch),
  };
}

/** Voxel walk over state.blocks; returns the first non-air block hit. */
export function raycastBlock(dim, origin, dir, maxDistance = 6) {
  const step = 0.04;
  let prev = null;
  for (let t = 0; t <= maxDistance; t += step) {
    const p = { x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t };
    const cell = { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) };
    const id = state.blocks.get(`${cell.x},${cell.y},${cell.z}`);
    if (id && id !== "minecraft:air") {
      let face = "down";
      if (prev) {
        const dx = prev.x - cell.x;
        const dy = prev.y - cell.y;
        const dz = prev.z - cell.z;
        if (dx > 0) face = "west";
        else if (dx < 0) face = "east";
        else if (dy > 0) face = "down";
        else if (dy < 0) face = "up";
        else if (dz > 0) face = "north";
        else if (dz < 0) face = "south";
      }
      const block = dim.getBlock(cell);
      return {
        block,
        face,
        faceLocation: { x: p.x - cell.x, y: p.y - cell.y, z: p.z - cell.z },
        distance: t,
      };
    }
    prev = cell;
  }
  return undefined;
}

function entityBox(ent) {
  const b = ent.bounds ?? { width: 0.8, height: 0.9 };
  const l = ent.location;
  return {
    min: { x: l.x - b.width / 2, y: l.y, z: l.z - b.width / 2 },
    max: { x: l.x + b.width / 2, y: l.y + b.height, z: l.z + b.width / 2 },
  };
}

function rayBox(origin, dir, box, maxDistance) {
  let tmin = 0;
  let tmax = maxDistance;
  for (const axis of ["x", "y", "z"]) {
    const d = dir[axis];
    if (Math.abs(d) < 1e-9) {
      if (origin[axis] < box.min[axis] || origin[axis] > box.max[axis]) return null;
      continue;
    }
    let t1 = (box.min[axis] - origin[axis]) / d;
    let t2 = (box.max[axis] - origin[axis]) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  return tmin;
}

/** Ray vs entity AABBs, nearest first (players are not targets). */
export function raycastEntities(origin, dir, maxDistance = 6) {
  const hits = [];
  for (const ent of state.entities) {
    if (!ent.isValid) continue;
    const t = rayBox(origin, dir, entityBox(ent), maxDistance);
    if (t !== null) hits.push({ entity: ent, distance: t });
  }
  return hits.sort((a, b) => a.distance - b.distance);
}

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
    spawnItem: (itemStack, loc) => {
      const e = new MockEntity("minecraft:item", loc, { dimension: dim });
      e.stack = itemStack;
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
    this.rotation = options.rotation ?? { x: 0, y: 0 };
    this.bounds = options.bounds ?? { width: 0.8, height: 0.9 };
    this.props = new Map();
    this.inventory = new Container(
      typeId === "utils:boxstore" ? 27 : typeId === "utils:bpstore" ? 54 : 9,
    );
  }
  getComponent(id) {
    if (id === "minecraft:inventory") return { container: this.inventory };
    if (id === "minecraft:item" && this.stack) {
      const ent = this;
      return {
        get itemStack() {
          return ent.stack;
        },
        set itemStack(v) {
          ent.stack = v;
        },
      };
    }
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
    this.location = { x: 0.5, y: 100, z: 0.5 };
    this.velocity = { x: 0, y: 0, z: 0 };
    this.rotation = { x: 31.9, y: 0 }; // aimed at the Storage Box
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
  // Same accounting as Bedrock: key bytes + value bytes per property.
  getDynamicPropertyTotalByteCount() {
    let total = 0;
    for (const [k, v] of this.props) {
      const text = typeof v === "string" ? v : JSON.stringify(v);
      total += String(k).length + String(text ?? "").length;
    }
    return total;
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
    return rotToDir(this.rotation);
  }
  getRotation() {
    return { ...this.rotation };
  }
  setRotation(rot) {
    this.rotation = { x: Number(rot?.x ?? 0), y: Number(rot?.y ?? 0) };
  }
  teleport(loc) {
    this.location = { ...loc };
  }
  getHeadLocation() {
    return { x: this.location.x, y: this.location.y + 1.62, z: this.location.z };
  }
  getBlockFromViewDirection(options = {}) {
    return raycastBlock(this.dimension, this.getHeadLocation(), this.getViewDirection(), options.maxDistance ?? 6);
  }
  getEntitiesFromViewDirection(options = {}) {
    return raycastEntities(this.getHeadLocation(), this.getViewDirection(), options.maxDistance ?? 6);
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
    playerButtonInput: {
      subscribe: (cb) => (handlers("after:playerButtonInput").push(cb), cb),
      unsubscribe() {},
    },
    entityContainerClosed: {
      subscribe: (cb) => (handlers("after:entityContainerClosed").push(cb), cb),
      unsubscribe() {},
    },
    entityContainerOpened: {
      subscribe: (cb) => (handlers("after:entityContainerOpened").push(cb), cb),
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
