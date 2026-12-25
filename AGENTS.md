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
