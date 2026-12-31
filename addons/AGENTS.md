# dev/addons workspace (Bedrock addons)

- One folder per addon: `<addon>/{addon.json, bp/, rp/, README.md, <Name>.mcaddon}`. `addon.json` drives discovery.
- `npm run ship` = validate + test + build + install. `npm run new -- <id> "Name"` scaffolds the next addon.
- Commit each addon change to git as you make it; do not leave the live world pack ahead of the repo. Before syncing to BDS, verify the source pack has the current blocks/textures/scripts - full `sync-utils.ps1` uses `robocopy /MIR` and a stale worktree will downgrade/delete live-only files.
- In animal pens, keep solid blocks (hay, chests, cauldrons, etc.) at least one empty block away from fences/gates; pigs and other mobs can jump over from a block next to the fence.
- `npm run open` shows the live dev-pack folder. Game must be fully restarted to see new dev packs.
- Never hand-edit `<Name>.mcaddon` (build artifact). Tune numbers in `bp/scripts/config.js`.
- `bp/scripts/physics.js` is pure (no `@minecraft/server` import) so `tests/run.mjs` can unit test it;
  keep it that way. `tools/gen-art.mjs` regenerates every PNG from code.
- Install target is `behavior_packs`/`resource_packs` (what an import produces). `development_*_packs`
  (`--dev`) never showed up in this 1.26 build's add-on picker AND registered the UUIDs, which made
  every later .mcaddon double-click fail with "duplicate pack detected". Exactly one copy of a pack
  may exist across all com.mojang roots.
- Global Resources = resource packs only (per player, all worlds). Behavior packs are always per world:
  Play > edit world > Add-ons > Behavior Packs. Never tell the user to look for a BP globally.
- Hot reload = `npm run watch` (auto copy on save) + `/reload all` in game (needs cheats). `/reload`
  alone refreshes functions + scripts only, not textures/models/items.
- Multiplayer: a guest client owns its own movement, so an impulse (applyKnockback) sent to a guest
  is silently ignored. Detect it (they keep falling while we hover-correct them) and switch them to
  status effects: speed for the fast run/line, levitation to climb, slow_falling to hover. The host
  keeps the precise impulse controller. Tune in config.remote.
- BDS/Realm: the world is not hosted on a player device, so EVERY player is remote -> set
  config.remote.force to "always". Install with "npm run bds -- --server <dir>" (copies packs, writes
  world_*_packs.json, sets texturepack-required). Consoles (Xbox/PS/Switch) cannot join a dedicated
  server at all - only Realms or a world hosted by a player.
- UI/UX/visual changes MUST be verified in the preview harness before shipping (design: docs/preview-harness-plan.md):
  - Component tests: `node tests/preview/run-preview.mjs` (real box.js/backpack.js UI flows via the bridge),
    `node tests/preview/run-world.mjs` (phase 2: 3D world description, raycasts, 3D-driven events) and
    `node tests/preview/run-backpack.mjs` (backpack end-to-end: menus, withdrawal, rules, config migration).
  - Browser preview: `node tests/preview/server.mjs` -> http://127.0.0.1:8790/ (real addon scripts on a mock
    Bedrock runtime; click forms, fire world events, read the state snapshot; the 3D panel renders the mock
    world with three.js and lets you raycast/punch/interact; drive with Chrome/preview tools or CDP).
  - Harness files: tests/preview/{preview-loader,preview-server,preview-ui,harness,server}.mjs +
    public/{index.html,world.js,vendor/three.module.min.js}.
    Add missing API/events to preview-server.mjs / preview-ui.mjs when a flow isn't covered (small change);
    if it needs a big change (console-specific rendering, JSON-UI), call that out instead of guessing.
    Preview proves flow/icons/state, not Xbox rendering - say what still needs a console check.
