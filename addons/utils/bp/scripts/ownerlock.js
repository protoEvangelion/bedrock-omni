import { ItemStack, system, world } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";

// Owner-locked blocks: utils:hardglass and any vanilla *_door.
// Owners are stored in a world dynamic property as JSON:
//   "<dimensionId>:<x>,<y>,<z>" -> { id: player.id, name: player.name }
const PROP = "ut_owners";
const REGION_PROP = "ut_regions";
const CODE_PROP = "ut_door_codes";
const GLASS = "utils:hardglass";
const DEEPWOOD = "utils:deepdarkwood";
const BROWN_WOOD = "utils:darkbrownwood";
const SOLID_LOCKED = new Set([GLASS, DEEPWOOD, BROWN_WOOD]);

function loadOwners() {
  try {
    const raw = world.getDynamicProperty(PROP);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveOwners(map) {
  try {
    world.setDynamicProperty(PROP, JSON.stringify(map));
  } catch (e) {
    console.warn(`[ownerlock] saveOwners failed: ${e}`);
  }
}

function loadRegions() {
  try {
    const raw = world.getDynamicProperty(REGION_PROP);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveRegions(list) {
  try {
    world.setDynamicProperty(REGION_PROP, JSON.stringify(list));
  } catch (e) {
    console.warn(`[ownerlock] saveRegions failed: ${e}`);
  }
}

function regionOwner(regions, dimension, loc) {
  const x = Math.floor(loc.x), y = Math.floor(loc.y), z = Math.floor(loc.z);
  for (const r of regions) {
    if (r.dim !== dimension.id) continue;
    if (x >= r.x1 && x <= r.x2 && y >= r.y1 && y <= r.y2 && z >= r.z1 && z <= r.z2) return r.owner;
  }
  return null;
}

function ownerFor(regions, map, dimension, loc) {
  return regionOwner(regions, dimension, loc) || ownerAt(map, dimension, loc);
}

function key(dimension, loc) {
  return `${dimension.id}:${Math.floor(loc.x)},${Math.floor(loc.y)},${Math.floor(loc.z)}`;
}

function isDoor(id) {
  return typeof id === "string" && id.endsWith("_door");
}

function isProtected(id) {
  return SOLID_LOCKED.has(id) || isDoor(id);
}

function ownerAt(map, dimension, loc) {
  return map[key(dimension, loc)];
}

function nearbyOwner(map, dimension, loc, radius = 64) {
  const prefix = `${dimension.id}:`;
  let best = null;
  let bestD = radius * radius;
  for (const [k, o] of Object.entries(map)) {
    if (!k.startsWith(prefix)) continue;
    const parts = k.slice(prefix.length).split(",");
    const dx = Number(parts[0]) - loc.x;
    const dy = Number(parts[1]) - loc.y;
    const dz = Number(parts[2]) - loc.z;
    const d = dx * dx + dy * dy + dz * dz;
    if (d <= bestD) {
      best = o;
      bestD = d;
    }
  }
  return best;
}

function loadDoorCodes() {
  try {
    const raw = world.getDynamicProperty(CODE_PROP);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveDoorCodes(map) {
  try {
    world.setDynamicProperty(CODE_PROP, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

function lowerDoorBlock(dimension, block) {
  if (!block) return null;
  let b = block;
  try {
    if (b.permutation.getState("upper_block_bit") === true) {
      const below = dimension.getBlock({ x: Math.floor(b.location.x), y: Math.floor(b.location.y) - 1, z: Math.floor(b.location.z) });
      if (below && isDoor(below.typeId)) b = below;
    }
  } catch {
    /* ignore */
  }
  try {
    const below2 = dimension.getBlock({ x: Math.floor(b.location.x), y: Math.floor(b.location.y) - 1, z: Math.floor(b.location.z) });
    if (below2 && below2.typeId === b.typeId) b = below2;
  } catch {
    /* ignore */
  }
  return b;
}

function setDoorOpen(dimension, lowerLoc, open) {
  for (const dy of [0, 1]) {
    try {
      const b = dimension.getBlock({ x: Math.floor(lowerLoc.x), y: Math.floor(lowerLoc.y) + dy, z: Math.floor(lowerLoc.z) });
      if (b && isDoor(b.typeId)) b.setPermutation(b.permutation.withState("open_bit", open));
    } catch {
      /* ignore */
    }
  }
}

function promptSetDoorCode(player, dimension, lowerLoc) {
  try {
    const form = new ModalFormData()
      .title("Door Passcode")
      .textField("Set a 4-digit passcode (anyone can use it to open)", "e.g. 1234");
    form.show(player).then((res) => {
      if (res.canceled) return;
      const code = String(res.formValues?.[0] ?? "").trim();
      if (!/^\d{4}$/.test(code)) {
        player.sendMessage("Passcode must be exactly 4 digits. Sneak + use the door to try again.");
        return;
      }
      const codes = loadDoorCodes();
      codes[key(dimension, lowerLoc)] = { code, ownerId: player.id, ownerName: player.name };
      saveDoorCodes(codes);
      player.sendMessage(`Door passcode set: ${code}`);
      console.log(`[doorcode] ${player.name} set passcode on ${key(dimension, lowerLoc)}`);
    }).catch(() => {});
  } catch {
    /* ignore */
  }
}

function promptUseDoor(player, dimension, lowerLoc, block) {
  try {
    const form = new ModalFormData()
      .title("Door Locked")
      .textField("Enter the 4-digit passcode", "****");
    form.show(player).then((res) => {
      if (res.canceled) return;
      const code = String(res.formValues?.[0] ?? "").trim();
      const codes = loadDoorCodes();
      const rec = codes[key(dimension, lowerLoc)];
      if (!rec || !/^\d{4}$/.test(code) || code !== rec.code) {
        player.sendMessage("Wrong passcode.");
        return;
      }
      const dim = player.dimension;
      setDoorOpen(dim, lowerLoc, true);
      system.runTimeout(() => {
        const cur = dim.getBlock({ x: Math.floor(lowerLoc.x), y: Math.floor(lowerLoc.y), z: Math.floor(lowerLoc.z) });
        if (cur && isDoor(cur.typeId)) setDoorOpen(dim, lowerLoc, false);
      }, 70);
    }).catch(() => {});
  } catch {
    /* ignore */
  }
}

function deny(player, owner, what) {
  try {
    player.sendMessage(`That ${what} belongs to ${owner?.name ?? "someone else"}`);
  } catch {
    /* ignore */
  }
}

export function initOwnerLock() {
  system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id === "utils:owners") console.log(`[ownerlock] owners=${Object.keys(loadOwners()).length} regions=${JSON.stringify(loadRegions())}`);
    if (ev.id === "utils:doorcodes") console.log(`[doorcode] codes: ${JSON.stringify(loadDoorCodes())}`);
    if (ev.id === "utils:doorcode") {
      try {
        const pl = ev.sourceEntity;
        if (!pl || pl.typeId !== "minecraft:player") return;
        const code = String(ev.message ?? "").trim();
        if (!/^\d{4}$/.test(code)) {
          pl.sendMessage("Usage: /scriptevent utils:doorcode 1234");
          return;
        }
        const dim = pl.dimension;
        const p = pl.location;
        let best = null;
        let bestD = 999;
        for (let x = Math.floor(p.x) - 6; x <= Math.floor(p.x) + 6; x++) {
          for (let y = Math.floor(p.y) - 4; y <= Math.floor(p.y) + 4; y++) {
            for (let z = Math.floor(p.z) - 6; z <= Math.floor(p.z) + 6; z++) {
              const b = dim.getBlock({ x, y, z });
              if (b && isDoor(b.typeId)) {
                const dx = x + 0.5 - p.x;
                const dy = y + 0.5 - p.y;
                const dz = z + 0.5 - p.z;
                const d = dx * dx + dy * dy + dz * dz;
                if (d < bestD) {
                  bestD = d;
                  best = lowerDoorBlock(dim, b);
                }
              }
            }
          }
        }
        if (!best) {
          pl.sendMessage("No door found within 6 blocks.");
          return;
        }
        const codes = loadDoorCodes();
        codes[key(dim, best.location)] = { code, ownerId: pl.id, ownerName: pl.name };
        saveDoorCodes(codes);
        pl.sendMessage(`Door passcode set: ${code}`);
      } catch {
        /* ignore */
      }
    }
  });

  // Iron golem guard: village golems ignore light level, so remove any golem
  // that spawns/stands on utils:hardglass (no drops, no damage).
  const GLASS_ID = "utils:hardglass";
  const SOLID_IDS = new Set([GLASS_ID, "utils:deepdarkwood", "utils:darkbrownwood"]);
  function cullGolemOnGlass(entity) {
    try {
      if (entity.typeId !== "minecraft:iron_golem") return;
      const loc = entity.location;
      const dim = entity.dimension;
      const below = dim.getBlock({ x: Math.floor(loc.x), y: Math.floor(loc.y) - 1, z: Math.floor(loc.z) });
      const feet = dim.getBlock({ x: Math.floor(loc.x), y: Math.floor(loc.y), z: Math.floor(loc.z) });
      const wet = (b) => b && (b.typeId === "minecraft:water" || b.typeId === "minecraft:flowing_water");
      // Keep golems spawning/standing in water (iron farm water pads/channels),
      // even when the glass is underneath the water.
      if (wet(feet) || wet(below)) return;
      if (SOLID_IDS.has(below?.typeId) || SOLID_IDS.has(feet?.typeId)) {
        entity.remove();
        console.log(`[ironguard] removed iron golem on locked block at ${Math.floor(loc.x)},${Math.floor(loc.y)},${Math.floor(loc.z)}`);
      }
    } catch {
      /* ignore */
    }
  }
  world.afterEvents.entitySpawn.subscribe((event) => {
    cullGolemOnGlass(event.entity);
  });
  system.runInterval(() => {
    try {
      for (const dim of ["minecraft:overworld", "minecraft:nether", "minecraft:the_end"]) {
        try {
          for (const e of world.getDimension(dim).getEntities({ type: "minecraft:iron_golem" })) cullGolemOnGlass(e);
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
  }, 40);
  // Record the placer as owner.
  world.afterEvents.playerPlaceBlock.subscribe((event) => {
    try {
      const id = event.block?.typeId;
      if (!isProtected(id)) return;
      const map = loadOwners();
      const regions = loadRegions();
      const owner = { id: event.player.id, name: event.player.name };
      const loc = event.block.location;
      const dim = event.block.dimension;
      if (!regionOwner(regions, dim, loc)) {
        map[key(dim, loc)] = owner;
        if (isDoor(id)) {
          // Doors occupy two blocks; record both halves (and one below in case
          // the event reports the upper half).
          for (const dy of [-1, 1]) {
            map[key(dim, { x: loc.x, y: loc.y + dy, z: loc.z })] = owner;
          }
        }
        saveOwners(map);
      }
      if (isDoor(id)) {
        const lower = lowerDoorBlock(dim, event.block);
        if (lower) {
          const lowLoc = { x: Math.floor(lower.location.x), y: Math.floor(lower.location.y), z: Math.floor(lower.location.z) };
          const placer = event.player;
          system.runTimeout(() => {
            try {
              promptSetDoorCode(placer, dim, lowLoc);
            } catch {
              /* ignore */
            }
          }, 10);
        }
      }
    } catch {
      /* ignore */
    }
  });

  // Only the owner may break protected blocks.
  world.beforeEvents.playerBreakBlock.subscribe((event) => {
    try {
      const id = event.block?.typeId;
      if (!isProtected(id)) return;
      const map = loadOwners();
      const regions = loadRegions();
      let owner = ownerFor(regions, map, event.dimension, event.block.location);
      if (!owner) {
        const near = nearbyOwner(map, event.dimension, event.block.location, 64);
        if (near) {
          owner = near;
          map[key(event.dimension, event.block.location)] = near;
          saveOwners(map);
          console.log(`[ownerlock] auto-claimed ${id} at ${Math.floor(event.block.location.x)},${Math.floor(event.block.location.y)},${Math.floor(event.block.location.z)} for ${near.name} (break attempt by ${event.player.name})`);
        }
      }
      if (owner && owner.id !== event.player.id) {
        event.cancel = true;
        console.log(`[ownerlock] denied ${event.player.name} breaking ${id} at ${Math.floor(event.block.location.x)},${Math.floor(event.block.location.y)},${Math.floor(event.block.location.z)} owned by ${owner.name}`);
        deny(event.player, owner, SOLID_LOCKED.has(id) ? (id === GLASS ? "glass block" : "wood block") : "door");
      }
    } catch {
      /* ignore */
    }
  });

  // Clean up ownership records after a break.
  world.afterEvents.playerBreakBlock.subscribe((event) => {
    try {
      const map = loadOwners();
      const loc = event.block.location;
      let changed = false;
      for (const dy of [-1, 0, 1]) {
        const k = key(event.dimension, { x: loc.x, y: loc.y + dy, z: loc.z });
        if (k in map) {
          delete map[k];
          changed = true;
        }
      }
      if (changed) saveOwners(map);
      const codes = loadDoorCodes();
      let codeChanged = false;
      for (const dy of [-1, 0, 1]) {
        const k = key(event.dimension, { x: loc.x, y: loc.y + dy, z: loc.z });
        if (k in codes) {
          delete codes[k];
          codeChanged = true;
        }
      }
      if (codeChanged) saveDoorCodes(codes);
    } catch {
      /* ignore */
    }
  });

  // Only the owner may open/interact with a door, unless a passcode is set
  // (then anyone can open it with the code; owner sneak+use changes the code).
  world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      const id = event.block?.typeId;
      if (!isDoor(id)) return;
      const dim = event.block.dimension;
      const lower = lowerDoorBlock(dim, event.block);
      if (!lower) return;
      const lowLoc = { x: Math.floor(lower.location.x), y: Math.floor(lower.location.y), z: Math.floor(lower.location.z) };
      const map = loadOwners();
      const regions = loadRegions();
      const owner = ownerFor(regions, map, dim, lower.location);
      const codes = loadDoorCodes();
      const rec = codes[key(dim, lowLoc)];
      if (rec) {
        if (event.player.id === rec.ownerId) {
          if (event.player.isSneaking) {
            event.cancel = true;
            system.run(() => promptSetDoorCode(event.player, dim, lowLoc));
          }
          return;
        }
        // Passcode-protected door: anyone with the code may open it.
        event.cancel = true;
        system.run(() => promptUseDoor(event.player, dim, lowLoc, lower));
        return;
      }
      if (owner && owner.id === event.player.id) {
        if (event.player.isSneaking) {
          event.cancel = true;
          system.run(() => promptSetDoorCode(event.player, dim, lowLoc));
        }
        return;
      }
      if (owner) {
        event.cancel = true;
        deny(event.player, owner, "door");
      }
    } catch {
      /* ignore */
    }
  });

  // Girly tree-house candy machine (interact with the dispenser at -599,83,1144).
  const candyCooldown = new Map();
  const CANDY = [
    { id: "minecraft:cookie", name: "Cookie" },
    { id: "minecraft:sweet_berries", name: "Sweet Berries" },
    { id: "minecraft:glow_berries", name: "Glow Berries" },
    { id: "minecraft:apple", name: "Apple" },
    { id: "minecraft:melon_slice", name: "Melon Slice" },
    { id: "minecraft:golden_apple", name: "Golden Apple" },
  ];
  world.afterEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      const b = event.block;
      if (!b || b.x !== -599 || b.y !== 83 || b.z !== 1144 || b.dimension.id !== "minecraft:overworld") return;
      const p = event.player;
      const now = Date.now();
      if (now - (candyCooldown.get(p.id) ?? 0) < 1500) return;
      candyCooldown.set(p.id, now);
      const inv = p.getComponent("minecraft:inventory")?.container;
      if (!inv) return;
      const pick = CANDY[Math.floor(Math.random() * CANDY.length)];
      const item = new ItemStack(pick.id, 1);
      item.nameTag = "\u00a7d" + pick.name;
      inv.addItem(item);
      p.onScreenDisplay.setActionBar(`\u00a7dCandy Machine: ${pick.name}!`);
      p.playSound("random.pop");
    } catch {
      /* ignore */
    }
  });
}
