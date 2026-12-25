import { EquipmentSlot, system, world } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";

// ---------------------------------------------------------------------------
// Builder's Tool
//
// Left-click a block: copy its type as the build material.
// Use: open the menu (mode, facing, size, build). Sneak + use: build now.
// Preview: white stained glass ghost blocks at the anchor, refreshed whenever
// the menu closes or the shape changes, using the pointed block as the centre.
// ---------------------------------------------------------------------------

const state = new Map();
const previews = new Map();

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

function anchorOf(player) {
  // Prefer the block from the interaction event (always exact). Fall back to a
  // view raycast for clicks in the air.
  const s = state.get(player.id);
  if (s?.anchor && system.currentTick - s.anchorTick <= 20) {
    try {
      const dimension = world.getDimension(s.anchorDim);
      return { x: s.anchor.x, y: s.anchor.y, z: s.anchor.z, dimension };
    } catch {
      /* fall through to raycast */
    }
  }
  try {
    const hit = player.getBlockFromViewDirection({ maxDistance: 10 })?.block;
    if (hit) return { x: hit.x, y: hit.y, z: hit.z, dimension: hit.dimension };
  } catch {
    /* fall through */
  }
  // Nothing in view: anchor on the ground under the player (first solid block
  // below the feet, up to 4 down).
  try {
    const feet = player.location;
    const dim = player.dimension;
    for (let down = 1; down <= 4; down++) {
      const b = dim.getBlock({ x: Math.floor(feet.x), y: Math.floor(feet.y) - down, z: Math.floor(feet.z) });
      if (b && !b.isAir) return { x: b.x, y: b.y, z: b.z, dimension: dim };
    }
  } catch (err) {
    try {
      console.log(`[builder] anchor fallback threw: ${err}`);
    } catch {
      /* ignore */
    }
  }

  return undefined;
}

function shapeFor(s, anchor, view) {
  const out = [];
  const d = snapAxis(view);
  const p = { x: -d.z, z: d.x };
  const add = (x, y, z) => out.push({ x, y, z });

  if (s.mode === "circle") {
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
      ring((a, b) => add(anchor.x + a, anchor.y, anchor.z + b));
    } else {
      const ax = Math.abs(view.x);
      const ay = Math.abs(view.y);
      const az = Math.abs(view.z);
      if (ay >= ax && ay >= az) ring((a, b) => add(anchor.x + a, anchor.y, anchor.z + b));
      else if (ax >= az) ring((a, b) => add(anchor.x, anchor.y + b, anchor.z + a));
      else ring((a, b) => add(anchor.x + a, anchor.y + b, anchor.z));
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

function airTargets(player, shape) {
  const out = [];
  for (const pos of shape) {
    try {
      const b = player.dimension.getBlock(pos);
      if (b && b.isAir) out.push(pos);
    } catch {
      /* ignore */
    }
  }
  return out;
}

function clearPreview(player) {
  const set = previews.get(player.id);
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
  previews.delete(player.id);
}

function drawPreview(player) {
  const s = st(player);
  const anchor = anchorOf(player);
  clearPreview(player);
  if (!anchor) {
    try {
      console.log(`[builder] ${player.name} no anchor in view`);
    } catch {
      /* ignore */
    }
    return 0;
  }
  try {
    console.log(
      `[builder] ${player.name} anchor ${anchor.x},${anchor.y},${anchor.z} mode=${s.mode} facing=${s.facing} radius=${s.radius}`,
    );
  } catch {
    /* ignore */
  }
  const shape = airTargets(player, shapeFor(s, anchor, player.getViewDirection()));
  const set = new Set();
  for (const pos of shape) {
    try {
      const b = anchor.dimension.getBlock(pos);
      if (b && b.isAir) {
        b.setType(CONFIG.builder.previewBlock);
        set.add(`${pos.x},${pos.y},${pos.z}`);
      }
    } catch {
      /* ignore */
    }
  }
  previews.set(player.id, set);
  try {
    console.log(`[builder] ${player.name} preview blocks=${set.size}`);
  } catch {
    /* ignore */
  }
  return set.size;
}

function countMaterial(player, material) {
  let total = 0;
  try {
    const container = player.getComponent("minecraft:inventory")?.container;
    if (!container) return 0;
    for (let i = 0; i < container.size; i++) {
      const item = container.getItem(i);
      if (item && item.typeId === material) total += item.amount;
    }
  } catch {
    /* ignore */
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
  const anchor = anchorOf(player);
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
  clearPreview(player);
  let placed = 0;
  for (const pos of targets) {
    try {
      const b = anchor.dimension.getBlock(pos);
      if (b && (b.isAir || b.typeId === CONFIG.builder.previewBlock)) {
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

// Text menu: each use advances through Mode / Facing / Size up / Size down /
// Build / Close and applies that option, showing the result on the action bar.
// (server-ui forms need the Beta APIs experiment, which broke console joins, so
// this stays plain script.)
const menuStep = new Map();
const MENU = ["Mode", "Facing", "Size +1", "Size -1", "Build", "Close"];

function openMenu(player) {
  const s = st(player);
  const step = menuStep.get(player.id) ?? 0;
  try {
    console.log(`[builder] ${player.name} menu step ${step} (${MENU[step]})`);
  } catch {
    /* ignore */
  }
  const option = MENU[step];
  menuStep.set(player.id, (step + 1) % MENU.length);

  if (option === "Mode") s.mode = s.mode === "circle" ? "rect" : "circle";
  else if (option === "Facing") s.facing = s.facing === "horizontal" ? "vertical" : "horizontal";
  else if (option === "Size +1") {
    if (s.mode === "circle") s.radius++;
    else {
      s.width += 1;
      s.length += 1;
    }
  } else if (option === "Size -1") {
    if (s.mode === "circle") s.radius = Math.max(1, s.radius - 1);
    else {
      s.width = Math.max(1, s.width - 1);
      s.length = Math.max(1, s.length - 1);
    }
  } else if (option === "Build") {
    build(player);
    drawPreview(player);
    return;
  } else {
    menuStep.set(player.id, 0);
  }

  const size = s.mode === "circle" ? "radius " + s.radius : s.width + " x " + s.length;
  try {
    player.onScreenDisplay.setActionBar(
      `\u00a7b${option}\u00a7r | ${s.mode.toUpperCase()} ${s.facing} ${size} | next: ${MENU[menuStep.get(player.id)]}`,
    );
  } catch {
    /* ignore */
  }
  drawPreview(player);
}

// --- NPC dialogue menu ------------------------------------------------------
// A dialogue scene (bp/dialogue/builder.json) gives real buttons on consoles
// without the beta server-ui module. It needs an NPC entity to open on, so one
// hidden helper NPC is kept underground under the player when the menu opens.

function helperNpc(player) {
  try {
    const dim = player.dimension;
    const existing = dim.getEntities({ type: "minecraft:npc" });
    const loc = { x: Math.floor(player.location.x), y: Math.floor(player.location.y) - 6, z: Math.floor(player.location.z) };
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
  if (action === "mode") s.mode = s.mode === "circle" ? "rect" : "circle";
  else if (action === "facing") s.facing = s.facing === "horizontal" ? "vertical" : "horizontal";
  else if (action === "sizeup") {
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
    drawPreview(player);
    return;
  } else {
    drawPreview(player);
    return;
  }
  const size = s.mode === "circle" ? "radius " + s.radius : s.width + " x " + s.length;
  try {
    player.onScreenDisplay.setActionBar(`\u00a7b${s.mode.toUpperCase()} ${s.facing} ${size}\u007c ${s.material.replace("minecraft:", "")}`);
  } catch {
    /* ignore */
  }
  drawPreview(player);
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
  world.beforeEvents.playerBreakBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player) return;
      if (event.itemStack?.typeId !== IDS.buildTool && !holdingTool(player)) return;
      event.cancel = true;
      const s = st(player);
      const id = event.block?.typeId;
      if (id && id !== IDS.buildTool) {
        s.material = id;
        try {
          player.onScreenDisplay.setActionBar(
            `\u00a7bMaterial: ${id.replace("minecraft:", "").replace(/_/g, " ")}`,
          );
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
  });

  // Right-click comes in as itemUse (that is the trigger the gun proves works for
  // custom items); the block-interaction event fires on some clients too, so both
  // routes call the same handler with a same-tick debounce.
  const lastTrigger = new Map();
  function onUse(player, block) {
    const tick = system.currentTick;
    if (lastTrigger.get(player.id) === tick) return;
    lastTrigger.set(player.id, tick);
    if (block) {
      const s = st(player);
      s.anchor = { x: block.x, y: block.y, z: block.z };
      s.anchorDim = block.dimension.id;
      s.anchorTick = tick;
    }
    try {
      console.log(`[builder] use ${player.name} sneak=${player.isSneaking}`);
    } catch {
      /* ignore */
    }
    if (player.isSneaking) {
      build(player);
      return;
    }
    // Real button menu first; the text cycle stays as a fallback.
    drawPreview(player);
    if (!openDialogue(player)) openMenu(player);
  }

  world.afterEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player) return;
      if (event.itemStack?.typeId !== IDS.buildTool && !holdingTool(player)) return;
      onUse(player, event.block);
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

  // Dialogue buttons run /scriptevent utils:build <action>.
  system.afterEvents.scriptEventReceive.subscribe((event) => {
    try {
      if (event.id !== "utils:build") return;
      const player = event.initiator?.typeId === "minecraft:player" ? event.initiator : undefined;
      if (!player) return;
      console.log(`[builder] dialogue action ${event.message} from ${player.name}`);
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
