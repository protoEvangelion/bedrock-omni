# Addon Preview Harness - Plan

A browser-based, component-test style preview for the AAA Utils addon: the real
addon scripts run unchanged in Node against a mock Bedrock runtime, and a web
page renders the UI and lets a human or Chrome MCP drive events (select,
interact, punch, pickup, scriptevent).

## Why

- Bedrock has no DevTools and the Script API cannot open/drive UIs or render
  anything. Visual + flow verification currently needs a real client.
- Existing headless suite (`tests/lint.mjs`, `tests/run.mjs`) already loads the
  real scripts with `mock-loader.mjs`, `mock-server.mjs`, `mock-ui.mjs`.
- This harness upgrades that to an interactive "Cypress for addons": isolated
  component tests, not a full client emulator.

## Architecture

```
Browser (Chrome MCP drives it)                  Node harness
+-----------------------------+   HTTP poll    +----------------------------------+
| UI renderer                 | <------------> | 1. preview-server.mjs            |
|  ActionFormData / ModalForm |  forms/state   |    mock @minecraft/server        |
|  / CustomForm -> real DOM   |  ------------> |    world/player/entity/container |
|  item icons from RP PNGs    |  semantic      |    dynamic properties, inventory |
|                             |  events        | 2. preview-ui.mjs                |
| 3D view (three.js, phase 2) |                |    interactive server-ui mock:   |
|  blocks + entity geo JSON   |                |    show() waits for browser      |
+-----------------------------+                | 3. harness.mjs                   |
                                               |    loads the REAL box.js /       |
                                               |    backpack.js, builds scenarios |
                                               |    serves /api/world (3D scene)  |
+----------------------------------+            +----------------------------------+
```

Events the browser can send in phase 1:

- form actions: action button index, modal submit/cancel, custom form row/col
  click, cancel
- world events: place box item, punch box, sneak+interact box, open backpack
  (sneak + interact block with empty hand), pick up item (typeId + amount),
  scriptevents (`utils:boxinfo`, `utils:bpinfo`, `utils:diag`)

Events added in phase 2 (the 3D view drives these):

- `look` {yaw, pitch} / `look_at` {x, y, z} - aim the mock player (degrees,
  Bedrock convention: yaw 0 = +Z, pitch +90 = straight down)
- `move` {x, y, z}, `sneak` {on}, `clear_hand`
- `hit_entity` {id, sneak} -> `after:entityHitEntity` (punch / sneak+punch)
- `interact_entity` {id, sneak} -> `before:playerInteractWithEntity`
- `interact_block` {x, y, z, sneak} -> `before:` + `after:playerInteractWithBlock`
- `break_block` {x, y, z} -> `before:playerBreakBlock` (cancel-able); when not
  cancelled the block leaves `state.blocks` and `after:playerBreakBlock` fires
- `pickup` also accepts `{id}` to pick up a specific drop entity

Assertions / state snapshot returned with each poll:

- active form (kind, title, body, buttons, components)
- player: name, chest slot item, main hand, messages (tail)
- box: entity id, container slots summary
- backpack: counts, view, page, cfg flags
- ui log (which form was shown / resolved)

`GET /api/world` returns the renderable world (phase 2):

- `rev` (bumped on every state-changing action; the browser only rebuilds then)
- `blocks`: every `state.blocks` entry with `id`, palette `color` and RP
  `texture` URL when `terrain_texture.json` has one
- `entities`: `utils:*` entities resolved through `rp/entity/*.entity.json` to
  bones/cubes from the matching `rp/models/**/*.geo.json` plus the texture URL;
  `minecraft:item` entities carry their stack and item icon URL
- `player`: location, rotation, head, viewDir, held/chest items
- `raycast`: the mock server's own view raycast (nearest entity hits + block
  hit) so the UI can show what the player is aiming at

## Phases

1. **UI-only renderer + event bridge** (done)
   - preview-loader redirects `@minecraft/server` / `@minecraft/server-ui`
   - interactive form mock + preview server harness + browser page
   - scenarios: Storage Box groups modal (CustomForm 3-per-row grid + Settings
     with Back), Backpack group/page menus (ActionFormData pages), pickup
     routing counters
2. **World 3D view** (done)
   - `tests/preview/public/world.js` (three.js, vendored at
     `public/vendor/three.module.min.js`) draws the mock world next to the form
     panel: voxel blocks, add-on entity models (bones/cubes with box-UV from the
     RP geo JSON + entity PNG), dropped items as item-icon sprites, a player
     marker with a look ray
   - cameras: **Player** (first person from the mock head + rotation) and
     **Orbit** (drag to rotate, wheel zoom, click to act)
   - browser raycast (`THREE.Raycaster`) picks the block/entity under the
     pointer, highlights it, shows a tooltip, then POSTs `look_at` (aim the mock
     player) + the semantic event: LMB = `hit_entity` / `break_block`, RMB or
     Shift+RMB = `interact_entity` / `interact_block`
   - the mock runtime answers real view raycasts (`getBlockFromViewDirection`,
     `getEntitiesFromViewDirection`) from `rotation`, so `box.js` placement and
     `backpack.js` open flows run off the 3D geometry
   - headless component tests: `node tests/preview/run-world.mjs`
3. **Snapshots/recordings**: replayable event scripts headless for CI.

## How to run

```
node tests/preview/server.mjs
# open http://127.0.0.1:8790/

node tests/preview/run-preview.mjs   # phase 1 UI flows (20 tests)
node tests/preview/run-world.mjs     # phase 2 world + raycast flows (16 tests)
node tests/preview/run-backpack.mjs  # backpack end-to-end flows (52 tests)
```

Not part of production server; localhost only, no game client involved.
`window.__world` in the page exposes `project({x,y,z})`, `hoverAt(x,y)`,
`clickAt(x,y,button,sneak)` and `setMode('player'|'orbit')` for scripted browser
driving (Chrome MCP / CDP).

## Limitations (by design)

- Layout/fonts approximate the Bedrock dialogs, not pixel-identical.
- Xbox-specific quirks (data-driven CustomForm rendering, controller focus,
  in-world model scale) still need a real console smoke test.
- The 3D view is a debug renderer: flat-shaded world blocks (no vanilla tile
  textures), approximate box-UV on entity cubes (no bone animation, no
  per-face UV rotation/mirror), placeholder sprites for vanilla items that have
  no add-on icon, no particles/sounds, no block-break progress.
- Entity hit boxes are the RP bounds, not vanilla entity hitboxes.
