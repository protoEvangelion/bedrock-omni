# Project notes

## Version control (mandatory)

- This directory is a git repo. **Commit every change set before you end your turn** - the diff is
  how the owner reviews work. Never leave the tree dirty.
- Stage new files explicitly (git add <path>), then git commit -m "<imperative one-liner>".
- Include what changed and why in the message body when the why is not obvious.
- Do not rewrite published history and do not git commit --amend a commit the owner already saw.
## Do NOT reboot the world without permission

- Never restart BDS or the panel (full `sync-utils.ps1`, `/api/restart`, stop/start) while anyone
  is playing until the owner explicitly says go ahead.
- Script-only changes (`bp/scripts/*.js`, `config.js`) go live with
  `sync-utils.ps1 -ScriptsOnly` - that is a hot reload and never kicks players.
- If a change needs content JSON (items, blocks, entities, recipes, textures, manifests) or a pack
  version bump, do the edit, commit it, and tell the owner that a restart is required and why, then
  wait. Do not reboot on your own initiative.

## LAN discovery: UDP 7551 and the Windows Minecraft client

- BDS announces the world on **UDP 7551**. Only ONE process can hold it.
- The **Windows Minecraft client (Minecraft.Windows.exe) grabs 7551 too**. If it is open on the server
  machine, BDS cannot bind 7551 and the world silently disappears from the Worlds tab for everyone
  (console and PC) - no error in the log. Restarting BDS while the client is still open does not help.
- Rule: close the Windows client (quit the app, not just the world), then restart BDS. Verify with
  `netstat -ano | findstr 7551` -> the owning pid must be bedrock_server.exe.
- Also learned: a world 'not showing up' is almost never the packs or the experiment flags.

## Testing the addon (run before every deploy)

Node is portable at `C:\Users\jaycg\tools\node22\node-v22.14.0-win-x64\node.exe`.

1. Static lint - `tests/lint.mjs`: durability > 32767, missing icon/texture keys, undeclared `IDS.*`, bad recipes, manifest version drift, BOMs.
2. Headless behaviour - `tests/run.mjs`: pack scripts against a fake @minecraft/server (jetpack physics, gun burst, lantern).
3. In-game GameTest - `tests/gametest-run.mjs`: ~50s, boots a throwaway BDS on port 19200 in `C:\Users\jaycg\bds-test`, clones the live world into `worlds/mytest`, patches Beta APIs flags, deploys `tests/gametest` and runs every test in the file. Never touches the live server. Needs the live server's world folder to exist.

    &  C:\Users\jaycg\dev\addons\tests\lint.mjs
    &  C:\Users\jaycg\dev\addons\tests\run.mjs
    &  C:\Users\jaycg\dev\addons\tests\gametest-run.mjs   # set GT_VERBOSE=1 to see server lines

Rules learned the hard way:
- Simulated players do not raise `playerInteractWithBlock` for custom items and have no sneak; use `itemUse`/`sim.useItemInSlot` and assert on effects (blocks, positions), not on view raycasts.
- A new script file needs a full restart; `reload`/`-ScriptsOnly` only re-reads files that already exist in the pack.
- Item JSON, blocks, entities, textures and the manifest are boot-time content: hot reload cannot change them (that is why dig speed / new items always need a restart).
- Before shipping anything with @minecraft/server-ui or the Beta APIs experiment, remember the console rejected those worlds with error 145 twice; the Builder's Tool uses a plain text menu because of it.
