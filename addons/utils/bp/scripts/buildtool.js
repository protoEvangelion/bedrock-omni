import { BlockPermutation, EquipmentSlot, system, world } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";

// ---------------------------------------------------------------------------
// Builder's Tool
//
// Left-click a block: copy its type as the build material.
// Use (right-click): open the NPC dialogue menu (shape, size, build).
// Sneak + use: build immediately.
// Preview: particle highlight around every block that would be placed - it live
// updates as you look at different blocks. The block you point at is the centre.
// ---------------------------------------------------------------------------

const state = new Map();
const lastTrigger = new Map();

function st(player) {
  let s = state.get(player.id);
  if (!s) {
    s = { material: "minecraft:stone", mode: "circle", facing: "horizontal", radius: 3, width: 5, length: 8 };
    state.set(player.id, s);
  }
  return s;
}

function snapAxis(view) {
  if (Math.abs(view.x) >= Math.abs(view.z)) return { x: view.x >= 0 ? 1 : -1, z: 0 };
  return { x: 0, z: view.z >= 0 ? 1 : -1 };
}

// The target is whatever block the player is looking at, refreshed live.
function lookAnchor(player) {
  try {
    const hit = player.getBlockFromViewDirection({ maxDistance: 12 })?.block;
    if (hit) return { x: hit.x, y: hit.y, z: hit.z, dimension: hit.dimension };
  } catch {
    /* fall through */
  }
  try {
    const feet = player.location;
    const dim = player.dimension;
    for (let down = 1; down <= 4; down++) {
      const b = dim.getBlock({ x: Math.floor(feet.x), y: Math.floor(feet.y) - down, z: Math.floor(feet.z) });
      if (b && !b.isAir) return { x: b.x, y: b.y, z: b.z, dimension: dim };
    }
  } catch {
    /* ignore */
  }
  return undefined;
}

function shapeFor(s, anchor, view) {
  const out = [];
  const d = snapAxis(view);
  const p = { x: -d.z, z: d.x };
  const add = (x, y, z) => out.push({ x, y, z });

  if (s.mode === "circle") {
    // Circles sit ON TOP of the block you are aiming at.
    const ay = anchor.y + 1;
    const r = s.radius;
    const rOuter = r + 0.5;
    const rInner = Math.max(0, r - 0.5);
    const ring = (cb) => {
      for (let a = -r; a <= r; a++) {
        for (let b = -r; b <= r; b++) {
          const dist = Math.hypot(a, b);
          if (dist <= rOuter && dist >= rInner) cb(a, b);
        }
      }
    };
    if (s.facing === "horizontal") {
      ring((a, b) => add(anchor.x + a, ay, anchor.z + b));
    } else {
      const ax = Math.abs(view.x);
      const ay2 = Math.abs(view.y);
      const az = Math.abs(view.z);
      if (ay2 >= ax && ay2 >= az) ring((a, b) => add(anchor.x + a, ay, anchor.z + b));
      else if (ax >= az) ring((a, b) => add(anchor.x, ay + b, anchor.z + a));
      else ring((a, b) => add(anchor.x + a, ay + b, anchor.z));
    }
    return out;
  }

  const half = Math.floor(s.width / 2);
  if (s.facing === "horizontal") {
    for (let i = 0; i < s.length; i++) {
      for (let j = -half; j <= half; j++) {
        add(anchor.x + d.x * i + p.x * j, anchor.y, anchor.z + d.z * i + p.z * j);
      }
    }
  } else {
    for (let h = 0; h < s.length; h++) {
      for (let j = -half; j <= half; j++) {
        add(anchor.x + p.x * j, anchor.y + h, anchor.z + p.z * j);
      }
    }
  }
  return out;
}

// Blocks the player body occupies: placing a ghost there shoves the player and
// then the move changes the target, which is what made the preview ping-pong.
function playerCells(player) {
  const loc = player.location;
  const x = Math.floor(loc.x);
  const y = Math.floor(loc.y);
  const z = Math.floor(loc.z);
  return new Set([`${x},${y},${z}`, `${x},${y + 1},${z}`]);
}

function airTargets(player, shape) {
  const out = [];
  const body = playerCells(player);
  for (const pos of shape) {
    const key = `${pos.x},${pos.y},${pos.z}`;
    if (body.has(key)) continue;
    try {
      const b = player.dimension.getBlock(pos);
      // The ghost blocks are glass: they must still count as placeable, or the
      // preview would delete and recreate itself every tick (visible flashing).
      if (b && (b.isAir || b.typeId === CONFIG.builder.previewBlock)) out.push(pos);
    } catch {
      /* ignore */
    }
  }
  return out;
}

// Ghost preview: clear glass blocks (transparent, with visible edges) placed in
// air wherever the build would go. No particles.
const ghosts = new Map(); // playerId -> Set of "x,y,z"

function clearGhost(player) {
  const set = ghosts.get(player.id);
  if (!set) return;
  for (const key of set) {
    const [x, y, z] = key.split(",").map(Number);
    try {
      const b = player.dimension.getBlock({ x, y, z });
      if (b && b.typeId === CONFIG.builder.previewBlock) b.setType("minecraft:air");
    } catch {
      /* ignore */
    }
  }
  ghosts.delete(player.id);
}

function drawGhost(player, targets) {
  // Diff instead of clear-and-redraw: removing and re-adding the same block every
  // tick is what made the ghost flash.
  const next = new Set();
  for (const t of targets) next.add(`${t.x},${t.y},${t.z}`);
  const prev = ghosts.get(player.id) ?? new Set();
  let changed = false;

  for (const key of prev) {
    if (next.has(key)) continue;
    const [x, y, z] = key.split(",").map(Number);
    try {
      const b = player.dimension.getBlock({ x, y, z });
      if (b && b.typeId === CONFIG.builder.previewBlock) b.setType("minecraft:air");
    } catch {
      /* ignore */
    }
    changed = true;
  }
  for (const key of next) {
    if (prev.has(key)) continue;
    const [x, y, z] = key.split(",").map(Number);
    try {
      const b = player.dimension.getBlock({ x, y, z });
      if (b && b.isAir) {
        try {
          b.setPermutation(BlockPermutation.resolve(CONFIG.builder.previewBlock));
        } catch {
          b.setType(CONFIG.builder.previewBlock);
        }
        changed = true;
      }
    } catch {
      /* ignore */
    }
  }
  if (changed || prev.size === 0) ghosts.set(player.id, next);
  else ghosts.set(player.id, prev);
}

function countMaterial(player, material) {
  let total = 0;
  try {
    const inventory = player.getComponent("minecraft:inventory");
    const container = inventory?.container;
    if (!container) {
      console.warn(`[builder] ${player.name}: no inventory component (component=${!!inventory})`);
      return 0;
    }
    const seen = [];
    for (let i = 0; i < container.size; i++) {
      const item = container.getItem(i);
      if (!item) continue;
      if (seen.length < 8) seen.push(`${item.typeId}x${item.amount}`);
      if (item.typeId === material) total += item.amount;
    }
    if (total === 0) {
      console.warn(`[builder] ${player.name}: wanted ${material}, inventory=[${seen.join(", ")}] (size=${container.size})`);
    }
  } catch (err) {
    console.warn(`[builder] countMaterial failed: ${err}`);
  }
  return total;
}

function consumeMaterial(player, material, count) {
  try {
    const container = player.getComponent("minecraft:inventory")?.container;
    if (!container) return;
    for (let i = 0; i < container.size && count > 0; i++) {
      const item = container.getItem(i);
      if (!item || item.typeId !== material) continue;
      const take = Math.min(item.amount, count);
      item.amount -= take;
      count -= take;
      container.setItem(i, item.amount > 0 ? item : undefined);
    }
  } catch {
    /* ignore */
  }
}

function build(player) {
  const s = st(player);
  const anchor = lookAnchor(player);
  clearGhost(player);
  if (!anchor) {
    player.onScreenDisplay.setActionBar("\u00a7cNo block in view");
    return;
  }
  const targets = airTargets(player, shapeFor(s, anchor, player.getViewDirection()));
  const need = targets.length;
  const have = countMaterial(player, s.material);
  if (need === 0) {
    player.onScreenDisplay.setActionBar("\u00a7eNothing to place (no air in that shape)");
    return;
  }
  if (have < need) {
    player.onScreenDisplay.setActionBar(
      `\u00a7cNeed ${need} ${s.material.replace("minecraft:", "").replace(/_/g, " ")}, you have ${have}`,
    );
    return;
  }
  let placed = 0;
  for (const pos of targets) {
    try {
      const b = anchor.dimension.getBlock(pos);
      if (b && b.isAir) {
        b.setType(s.material);
        placed++;
      }
    } catch {
      /* ignore */
    }
  }
  consumeMaterial(player, s.material, placed);
  player.onScreenDisplay.setActionBar(
    `\u00a7aBuilt ${placed} ${s.material.replace("minecraft:", "").replace(/_/g, " ")}`,
  );
}

// --- NPC dialogue menu ------------------------------------------------------

function helperNpc(player) {
  try {
    const dim = player.dimension;
    const existing = dim.getEntities({ type: "minecraft:npc" });
    const loc = {
      x: Math.floor(player.location.x),
      y: Math.floor(player.location.y) - 6,
      z: Math.floor(player.location.z),
    };
    if (existing.length > 0) {
      existing[0].teleport(loc);
      return existing[0];
    }
    return dim.spawnEntity("minecraft:npc", loc);
  } catch (err) {
    try {
      console.warn(`[builder] npc helper failed: ${err}`);
    } catch {
      /* ignore */
    }
    return undefined;
  }
}

function openDialogue(player) {
  const npc = helperNpc(player);
  if (!npc) return false;
  try {
    const res = player.dimension.runCommand(`dialogue open @e[type=npc,c=1] "${player.name}" utils:builder`);
    return (res?.successCount ?? 0) > 0;
  } catch (err) {
    try {
      console.warn(`[builder] dialogue open failed: ${err}`);
    } catch {
      /* ignore */
    }
    return false;
  }
}

function applyAction(player, action) {
  const s = st(player);
  if (action === "circle" || action === "rect") {
    // Choosing a shape also flips horizontal / vertical, as requested.
    s.mode = action;
    s.facing = s.facing === "horizontal" ? "vertical" : "horizontal";
  } else if (action === "sizeup") {
    if (s.mode === "circle") s.radius++;
    else {
      s.width += 1;
      s.length += 1;
    }
  } else if (action === "sizedown") {
    if (s.mode === "circle") s.radius = Math.max(1, s.radius - 1);
    else {
      s.width = Math.max(1, s.width - 1);
      s.length = Math.max(1, s.length - 1);
    }
  } else if (action === "now") {
    build(player);
    return;
  } else {
    return;
  }
  const size = s.mode === "circle" ? "radius " + s.radius : s.width + " x " + s.length;
  try {
    player.onScreenDisplay.setActionBar(
      `\u00a7b${s.mode.toUpperCase()} ${s.facing} ${size}\u007c ${s.material.replace("minecraft:", "")}`,
    );
  } catch {
    /* ignore */
  }
  openDialogue(player);
}

function holdingTool(player) {
  try {
    const equippable = player.getComponent("minecraft:equippable");
    return equippable?.getEquipment(EquipmentSlot.Mainhand)?.typeId === IDS.buildTool;
  } catch {
    return false;
  }
}

export function initBuilder() {
  // Left-click selects the block type instead of breaking it.
  world.beforeEvents.playerBreakBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player) return;
      if (!player.isSneaking) return; // normal mining when not sneaking
      let held = false;
      try {
        held = holdingTool(player);
      } catch {
        held = false;
      }
      const evItem = event.itemStack?.typeId ?? "none";
      if (evItem !== IDS.buildTool && !held) return;
      console.log(`[builder] break-copy ${player.name} block=${event.block?.typeId} ev=${evItem} held=${held}`);
      event.cancel = true;
      const s = st(player);
      const id = event.block?.typeId;
      if (id && id !== IDS.buildTool && id !== CONFIG.builder.previewBlock) {
        s.material = id;
        const have = countMaterial(player, id);
        const pretty = id.replace("minecraft:", "").replace(/_/g, " ");
        try {
          player.onScreenDisplay.setActionBar(`\u00a7bBlock: ${pretty} \u00a77(${have} in inventory)`);
          player.sendMessage(`\u00a7bBuild block set to \u00a7f${pretty}\u00a7b (${have} in inventory)`);
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
  });

  function copyMaterial(player, id) {
    if (!id || id === IDS.buildTool || id === CONFIG.builder.previewBlock) return;
    const s = st(player);
    s.material = id;
    const have = countMaterial(player, id);
    const pretty = id.replace("minecraft:", "").replace(/_/g, " ");
    try {
      player.onScreenDisplay.setActionBar(`\u00a7bBlock: ${pretty} \u00a77(${have} in inventory)`);
      player.sendMessage(`\u00a7bBuild block set to \u00a7f${pretty}\u00a7b (${have} in inventory)`);
    } catch {
      /* ignore */
    }
  }

  // Left-click (tap, hold, sneak or not): hitBlock fires immediately, unlike
  // breakBlock which only fires when the block actually breaks.
  world.afterEvents.entityHitBlock.subscribe((event) => {
    try {
      const player = event.damagingEntity;
      if (!player || player.typeId !== "minecraft:player") return;
      if (!holdingTool(player)) return;
      // Only sneak + attack copies the material; plain attack is left alone.
      if (!player.isSneaking) return;
      copyMaterial(player, event.hitBlock?.typeId);
    } catch {
      /* ignore */
    }
  });

  function onUse(player) {
    const tick = system.currentTick;
    if (lastTrigger.get(player.id) === tick) return;
    lastTrigger.set(player.id, tick);
    if (!player.isSneaking) {
      // Right trigger builds; sneak + right trigger opens the menu.
      build(player);
      return;
    }
    // Show the selected material while the menu opens: the NPC dialogue is
    // static text and cannot render an item icon, so the current block is
    // announced in chat + action bar every time the menu opens.
    try {
      const s = st(player);
      const pretty = s.material.replace("minecraft:", "").replace(/_/g, " ");
      const have = countMaterial(player, s.material);
      player.onScreenDisplay.setActionBar(
        `\u00a7bBlock: ${pretty} (${have})\u00a7r | ${s.mode.toUpperCase()} ${s.facing}`,
      );
      player.sendMessage(`\u00a7bMenu: block \u00a7f${pretty}\u00a7b (${have}) | ${s.mode} ${s.facing}`);
    } catch {
      /* ignore */
    }
    openDialogue(player);
  }

  world.afterEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player) return;
      if (event.itemStack?.typeId !== IDS.buildTool && !holdingTool(player)) return;
      onUse(player);
    } catch (err) {
      try {
        console.warn(`[builder] interact failed: ${err}`);
      } catch {
        /* ignore */
      }
    }
  });

  world.afterEvents.itemUse.subscribe((event) => {
    try {
      const player = event.source;
      if (!player || event.itemStack?.typeId !== IDS.buildTool) return;
      onUse(player);
    } catch {
      /* ignore */
    }
  });

  // Live preview: while the tool is held, the block under the crosshair is the
  // target and the ghost outline follows it.
  system.runInterval(() => {
    for (const player of world.getAllPlayers()) {
      try {
        if (!holdingTool(player)) {
          clearGhost(player);
          continue;
        }
        const anchor = lookAnchor(player);
        if (!anchor) {
          clearGhost(player);
          continue;
        }
        const s = st(player);
        drawGhost(player, airTargets(player, shapeFor(s, anchor, player.getViewDirection())));
      } catch {
        /* ignore */
      }
    }
  }, CONFIG.builder.previewTicks);

  // Dialogue buttons run /scriptevent utils:build <action>.
  system.afterEvents.scriptEventReceive.subscribe((event) => {
    try {
      if (event.id !== "utils:build") return;
      const player = event.initiator?.typeId === "minecraft:player" ? event.initiator : undefined;
      if (!player) return;
      applyAction(player, (event.message || "").trim());
    } catch (err) {
      try {
        console.warn(`[builder] dialogue action failed: ${err}`);
      } catch {
        /* ignore */
      }
    }
  });
}
