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
+----------------------------------+            +----------------------------------+
```

Events the browser can send in phase 1:

- form actions: action button index, modal submit/cancel, custom form row/col
  click, cancel
- world events: place box item, punch box, sneak+interact box, open backpack
  (sneak + interact block with empty hand), pick up item (typeId + amount),
  scriptevents (`utils:boxinfo`, `utils:bpinfo`, `utils:diag`)

Assertions / state snapshot returned with each poll:

- active form (kind, title, body, buttons, components)
- player: name, chest slot item, main hand, messages (tail)
- box: entity id, container slots summary
- backpack: counts, view, page, cfg flags
- ui log (which form was shown / resolved)

## Phases

1. **UI-only renderer + event bridge** (this phase)
   - preview-loader redirects `@minecraft/server` / `@minecraft/server-ui`
   - interactive form mock + preview server harness + browser page
   - scenarios: Storage Box groups modal (CustomForm 3-per-row grid + Settings
     with Back), Backpack group/page menus (ActionFormData pages), pickup
     routing counters
2. **World 3D view**: three.js voxel blocks around the player + custom entity
   geometry (bones/cubes from RP geo JSON) + item PNG icons; browser
   raycast for view/interact/punch.
3. **Snapshots/recordings**: replayable event scripts headless for CI.

## How to run (phase 1)

```
node tests/preview/server.mjs
# open http://127.0.0.1:8790/
```

Not part of production server; localhost only, no game client involved.

## Limitations (by design)

- Layout/fonts approximate the Bedrock dialogs, not pixel-identical.
- Xbox-specific quirks (data-driven CustomForm rendering, controller focus,
  in-world model scale) still need a real console smoke test.
- Phase 1 does not render a game world; it renders forms + state panel.
