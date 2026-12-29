// Phase 2: browser 3D view of the mock Bedrock world.
//  - voxel blocks from /api/world (colour palette or RP terrain texture)
//  - add-on entity geometry from RP geo JSON (bones + cubes, box-UV textured)
//  - dropped item entities as PNG sprites (RP item_texture icons)
//  - raycast hover + click -> /api/action events (punch / interact / break)
import * as THREE from "/vendor/three.module.min.js";

const canvas = document.getElementById("worldCanvas");
const tooltip = document.getElementById("tooltip");
const aimInfo = document.getElementById("aimInfo");
const btnCam = document.getElementById("btnCam");
const chkSneak = document.getElementById("chkSneak");

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8fb6e0);
scene.fog = new THREE.Fog(0x8fb6e0, 22, 46);

const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 200);
const worldGroup = new THREE.Group();
scene.add(worldGroup);

scene.add(new THREE.HemisphereLight(0xffffff, 0x6b7a8a, 1.35));
const sun = new THREE.DirectionalLight(0xffffff, 1.1);
sun.position.set(6, 12, 4);
scene.add(sun);

const loader = new THREE.TextureLoader();
const texCache = new Map();
const matCache = new Map();
const boxGeo = new THREE.BoxGeometry(1, 1, 1);

function pixelTexture(url) {
  if (texCache.has(url)) return texCache.get(url);
  const tex = loader.load(url, () => scheduleRender());
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  texCache.set(url, tex);
  return tex;
}

function blockMaterial(b) {
  const key = b.texture ? "tex:" + b.texture : "col:" + b.color;
  if (!matCache.has(key)) {
    matCache.set(
      key,
      b.texture
        ? new THREE.MeshLambertMaterial({ map: pixelTexture(b.texture) })
        : new THREE.MeshLambertMaterial({ color: new THREE.Color(b.color) }),
    );
  }
  return matCache.get(key);
}

// ---------------------------------------------------------------- geometry

// Minecraft box-UV layout (pixels from the top-left of the texture atlas).
function boxUVRects(w, h, d, uv) {
  const [u, v] = uv;
  return {
    east: [u, v + d, d, h],
    west: [u + d + w, v + d, d, h],
    up: [u + d, v, w, d],
    down: [u + d + w, v, w, d],
    south: [u + d, v + d, w, h],
    north: [u + d + w + d, v + d, w, h],
  };
}

// BoxGeometry face order: +X, -X, +Y, -Y, +Z, -Z (4 verts each, TL TR BL BR).
const FACE_ORDER = ["east", "west", "up", "down", "south", "north"];

function applyBoxUV(geo, w, h, d, uv, tw, th) {
  const rects = boxUVRects(w, h, d, uv);
  const attr = geo.attributes.uv;
  FACE_ORDER.forEach((face, fi) => {
    const [rx, ry, rw, rh] = rects[face];
    const u0 = rx / tw;
    const u1 = (rx + rw) / tw;
    const vTop = 1 - ry / th;
    const vBot = 1 - (ry + rh) / th;
    const verts = [
      [u0, vTop],
      [u1, vTop],
      [u0, vBot],
      [u1, vBot],
    ];
    verts.forEach(([uu, vv], vi) => attr.setXY(fi * 4 + vi, uu, vv));
  });
  attr.needsUpdate = true;
}

function buildEntityMesh(e) {
  const group = new THREE.Group();
  group.position.set(e.location.x, e.location.y, -e.location.z);
  group.rotation.y = -(((e.rotation?.y ?? 0) * Math.PI) / 180);
  const model = e.model;
  if (!model) return group;
  const mat = new THREE.MeshLambertMaterial({ map: pixelTexture(model.texture) });
  for (const bone of model.bones) {
    for (const cube of bone.cubes) {
      const [ox, oy, oz] = cube.origin;
      const [sx, sy, sz] = cube.size;
      if (sx <= 0 || sy <= 0 || sz <= 0) continue;
      const geo = new THREE.BoxGeometry(sx / 16, sy / 16, sz / 16);
      applyBoxUV(geo, sx, sy, sz, cube.uv, model.textureWidth, model.textureHeight);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set((ox + sx / 2) / 16, (oy + sy / 2) / 16, -(oz + sz / 2) / 16);
      mesh.userData.pick = { kind: "entity", id: e.id, typeId: e.typeId, label: e.nameTag || e.typeId };
      group.add(mesh);
    }
  }
  return group;
}

function fallbackIcon(typeId) {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const g = c.getContext("2d");
  let h = 0;
  for (let i = 0; i < typeId.length; i++) h = (h * 31 + typeId.charCodeAt(i)) % 360;
  g.fillStyle = `hsl(${h}, 55%, 45%)`;
  g.fillRect(0, 0, 32, 32);
  g.strokeStyle = "rgba(255,255,255,0.5)";
  g.strokeRect(0.5, 0.5, 31, 31);
  g.fillStyle = "#fff";
  g.font = "bold 13px system-ui, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(typeId.split(":").pop().slice(0, 3).toUpperCase(), 16, 17);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const iconCache = new Map();
function iconTexture(item) {
  const key = item.icon ?? "fallback:" + item.typeId;
  if (iconCache.has(key)) return iconCache.get(key);
  const tex = item.icon ? pixelTexture(item.icon) : fallbackIcon(item.typeId);
  iconCache.set(key, tex);
  return tex;
}

function buildItemSprite(e) {
  const mat = new THREE.SpriteMaterial({
    map: iconTexture(e.item),
    transparent: true,
    alphaTest: 0.2,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.38, 0.38, 1);
  sprite.position.set(e.location.x, e.location.y + 0.2, -e.location.z);
  sprite.userData.pick = {
    kind: "entity",
    id: e.id,
    typeId: e.item.typeId,
    label: `${e.item.typeId} x${e.item.amount}`,
  };
  return sprite;
}

function buildPlayerMarker(player) {
  const g = new THREE.Group();
  g.position.set(player.location.x, player.location.y, -player.location.z);
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.15, 0.35), new THREE.MeshLambertMaterial({ color: 0x3b82f6 }));
  body.position.y = 0.7;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshLambertMaterial({ color: 0xd9a066 }));
  head.position.y = 1.55;
  g.add(body, head);
  // look ray so the player's aim is visible in orbit mode
  const origin = new THREE.Vector3(player.head.x, player.head.y, -player.head.z);
  const dir = new THREE.Vector3(player.viewDir.x, player.viewDir.y, -player.viewDir.z);
  const rayGeo = new THREE.BufferGeometry().setFromPoints([origin, origin.clone().add(dir.multiplyScalar(2.2))]);
  const ray = new THREE.Line(rayGeo, new THREE.LineBasicMaterial({ color: 0xffe14d }));
  ray.userData.noPick = true;
  scene.add(ray);
  markers.push(ray);
  return g;
}

// ---------------------------------------------------------------- state

let world = null;
let lastRev = -1;
let markers = [];
let hover = null;
let mode = "player"; // 'player' | 'orbit'
const orbit = { target: new THREE.Vector3(0.5, 100.5, -2.5), radius: 9, theta: -0.5, phi: 1.15 };

const hiEdge = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
  new THREE.LineBasicMaterial({ color: 0xffe14d }),
);
hiEdge.visible = false;
scene.add(hiEdge);

function clearWorld() {
  for (const child of [...worldGroup.children]) worldGroup.remove(child);
  for (const m of markers) scene.remove(m);
  markers = [];
}

function rebuild(w) {
  clearWorld();
  worldGroup.add(buildPlayerMarker(w.player));
  // blocks
  for (const b of w.blocks) {
    if (b.id === "minecraft:air") continue;
    const mesh = new THREE.Mesh(boxGeo, blockMaterial(b));
    mesh.position.set(b.x + 0.5, b.y + 0.5, -(b.z + 0.5));
    mesh.userData.pick = { kind: "block", x: b.x, y: b.y, z: b.z, typeId: b.id, label: b.id };
    worldGroup.add(mesh);
  }
  // entities (custom geo models + dropped item sprites)
  for (const e of w.entities) {
    let obj;
    if (e.kind === "item") {
      if (!e.item) continue;
      obj = buildItemSprite(e);
    } else {
      obj = buildEntityMesh(e);
      if (obj.children.length === 0) {
        // unknown entity type: simple placeholder box
        const ph = new THREE.Mesh(
          boxGeo,
          new THREE.MeshLambertMaterial({ color: 0xaa44aa }),
        );
        ph.scale.set(e.bounds.width, e.bounds.height, e.bounds.width);
        ph.position.y = e.bounds.height / 2;
        ph.userData.pick = { kind: "entity", id: e.id, typeId: e.typeId, label: e.nameTag || e.typeId };
        obj.add(ph);
      }
    }
    worldGroup.add(obj);
  }
  lastRev = w.rev;
  updateMarkerVisibility();
}

function updateMarkerVisibility() {
  for (const m of markers) m.visible = mode === "orbit";
  const playerMesh = worldGroup.children[0];
  if (playerMesh) playerMesh.visible = mode === "orbit";
}

// ---------------------------------------------------------------- camera

function applyCamera() {
  if (!world) return;
  const p = world.player;
  if (mode === "player") {
    camera.fov = 70;
    camera.position.set(p.head.x, p.head.y, -p.head.z);
    camera.lookAt(p.head.x + p.viewDir.x, p.head.y + p.viewDir.y, -(p.head.z + p.viewDir.z));
  } else {
    camera.fov = 55;
    const t = orbit.target;
    const sp = Math.sin(orbit.phi);
    camera.position.set(
      t.x + orbit.radius * sp * Math.sin(orbit.theta),
      t.y + orbit.radius * Math.cos(orbit.phi),
      t.z + orbit.radius * sp * Math.cos(orbit.theta),
    );
    camera.lookAt(t);
  }
  camera.updateProjectionMatrix();
}

function resize() {
  const w = canvas.clientWidth || 480;
  const h = canvas.clientHeight || 360;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

function scheduleRender() {
  /* render loop is continuous, nothing to schedule */
}

function renderLoop() {
  applyCamera();
  renderer.render(scene, camera);
  requestAnimationFrame(renderLoop);
}

// ---------------------------------------------------------------- picking

const raycaster = new THREE.Raycaster();
function pick(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  const nx = ((clientX - r.left) / r.width) * 2 - 1;
  const ny = -((clientY - r.top) / r.height) * 2 + 1;
  raycaster.setFromCamera({ x: nx, y: ny }, camera);
  const hits = raycaster.intersectObjects(worldGroup.children, true);
  for (const h of hits) {
    if (h.object.userData?.noPick) continue;
    let o = h.object;
    let found = null;
    while (o && o !== worldGroup) {
      if (o.userData?.pick) {
        found = o.userData.pick;
        break;
      }
      o = o.parent;
    }
    if (found) return { ...found, point: h.point, distance: h.distance };
  }
  return null;
}

function showHover(p) {
  hover = p;
  if (!p) {
    hiEdge.visible = false;
    tooltip.textContent = "hover the scene";
    return;
  }
  if (p.kind === "block") {
    hiEdge.position.set(p.x + 0.5, p.y + 0.5, -(p.z + 0.5));
    hiEdge.scale.set(1.004, 1.004, 1.004);
    hiEdge.visible = true;
    tooltip.textContent = `${p.label} @ ${p.x},${p.y},${p.z}  (LMB break, RMB use)`;
  } else {
    const e = world.entities.find((x) => x.id === p.id);
    const b = e?.bounds ?? { width: 0.8, height: 0.9 };
    hiEdge.position.set(p.point.x, p.point.y, p.point.z);
    hiEdge.scale.set(b.width + 0.15, b.height + 0.15, b.width + 0.15);
    hiEdge.position.y = (e?.location.y ?? p.point.y) + b.height / 2;
    hiEdge.visible = true;
    tooltip.textContent = `${e?.nameTag || p.label} (${p.typeId})  (LMB punch, RMB interact)`;
  }
}

// ---------------------------------------------------------------- actions

async function post(body) {
  const r = await fetch("/api/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

async function clickAction(p, action) {
  const sneak = !!chkSneak.checked;
  await post({ type: "look_at", x: p.point.x, y: p.point.y, z: -p.point.z });
  if (p.kind === "entity") {
    if (action === "punch") await post({ type: "hit_entity", id: p.id, sneak });
    else await post({ type: "interact_entity", id: p.id, sneak });
  } else if (p.kind === "block") {
    if (action === "punch") await post({ type: "break_block", x: p.x, y: p.y, z: p.z, sneak });
    else await post({ type: "interact_block", x: p.x, y: p.y, z: p.z, sneak });
  }
  await refresh();
}

async function refresh() {
  try {
    const r = await fetch("/api/world");
    const w = await r.json();
    world = w;
    if (w.rev !== lastRev) rebuild(w);
    updateAimInfo(w);
  } catch {
    /* server restarting */
  }
}

function updateAimInfo(w) {
  const ent = w.raycast.entities[0];
  const blk = w.raycast.block;
  const parts = [];
  if (ent) parts.push(`aim entity ${ent.typeId} (${ent.distance.toFixed(2)}m)`);
  if (blk) parts.push(`aim block ${blk.id} @ ${blk.x},${blk.y},${blk.z} (${blk.distance.toFixed(2)}m)`);
  aimInfo.textContent = parts.join(" | ") || "aim: nothing";
}

// ---------------------------------------------------------------- events

let drag = null;
canvas.addEventListener("mousedown", (e) => {
  drag = { x: e.clientX, y: e.clientY, moved: false, button: e.button };
  if (mode === "orbit" && e.button === 0) e.preventDefault();
});
canvas.addEventListener("mousemove", (e) => {
  if (drag) {
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 3) drag.moved = true;
    if (drag.moved && mode === "orbit" && drag.button === 0) {
      orbit.theta -= dx * 0.006;
      orbit.phi = Math.min(1.5, Math.max(0.15, orbit.phi - dy * 0.006));
      drag.x = e.clientX;
      drag.y = e.clientY;
      return;
    }
  }
  if (mode === "orbit") showHover(pick(e.clientX, e.clientY));
});
canvas.addEventListener("wheel", (e) => {
  if (mode !== "orbit") return;
  e.preventDefault();
  orbit.radius = Math.min(24, Math.max(2, orbit.radius + Math.sign(e.deltaY) * 0.6));
}, { passive: false });
canvas.addEventListener("mouseup", async (e) => {
  const d = drag;
  drag = null;
  if (!d || d.moved) return;
  const p = pick(e.clientX, e.clientY);
  if (!p) return;
  showHover(p);
  await clickAction(p, e.button === 2 ? "interact" : "punch");
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("mouseleave", () => showHover(null));

btnCam.addEventListener("click", () => {
  mode = mode === "player" ? "orbit" : "player";
  btnCam.textContent = mode === "player" ? "Camera: Player" : "Camera: Orbit";
  hiEdge.visible = false;
  updateMarkerVisibility();
  if (mode === "player") {
    tooltip.textContent = "player view: click what you see";
  } else {
    tooltip.textContent = "orbit view: drag to rotate, wheel to zoom, click to act";
  }
});

window.addEventListener("resize", resize);
resize();
renderLoop();
refresh();
setInterval(refresh, 500);

// test hooks for Chrome MCP driving
window.__world = {
  pick,
  project(p) {
    const v = new THREE.Vector3(p.x, p.y, -p.z).project(camera);
    const r = canvas.getBoundingClientRect();
    return {
      x: r.left + (v.x * 0.5 + 0.5) * r.width,
      y: r.top + (-v.y * 0.5 + 0.5) * r.height,
      nx: v.x,
      ny: v.y,
      visible: v.x >= -1 && v.x <= 1 && v.y >= -1 && v.y <= 1 && v.z < 1,
    };
  },
  hoverAt(x, y) {
    const p = pick(x, y);
    showHover(p);
    return p
      ? { kind: p.kind, id: p.id ?? null, typeId: p.typeId, label: p.label, x: p.x ?? null, y: p.y ?? null, z: p.z ?? null }
      : null;
  },
  async clickAt(x, y, button = 0, sneak = false) {
    const p = pick(x, y);
    if (!p) return { ok: false, error: "nothing under pointer" };
    chkSneak.checked = sneak;
    await clickAction(p, button === 2 ? "interact" : "punch");
    chkSneak.checked = false;
    return { ok: true, kind: p.kind, typeId: p.typeId, id: p.id ?? null, x: p.x ?? null, y: p.y ?? null, z: p.z ?? null };
  },
  setMode(m) {
    if (m !== mode) btnCam.click();
  },
  orbit,
  get mode() {
    return mode;
  },
  get world() {
    return world;
  },
  get hover() {
    return hover;
  },
};
