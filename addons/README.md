# dev/addons - Minecraft Bedrock addon workshop

One folder per addon. Each addon folder has its own **double-clickable `.mcaddon`** in its root,
plus the source packs it was built from.

```
C:\Users\daisy\dev\addons\
  jetpack\                      <- addon folder
    AAA-Jetpack.mcaddon         <- DOUBLE CLICK THIS (installs in Minecraft)
    addon.json                  <- metadata (name, version, pack labels, output file name)
    bp\                         <- behavior pack source: items, recipes, scripts
    rp\                         <- resource pack source: model, textures, particles
  tools\                        <- build / validate / test / install scripts
  tests\                        <- headless test suite
  package.json
```

## Daily loop

| Command | What it does |
| --- | --- |
| `npm run build` | rebuilds `<addon>/<Name>.mcaddon` for every addon |
| `npm run ship` | validate + test + build + install into the game's dev pack folders |
| `npm test` | 25 headless tests against a fake `@minecraft/server` |
| `npm run bench` | measures real flight speeds / fuel endurance |
| `npm run apply` | installs packs into the active profile (`behavior_packs` + `resource_packs`) |
| `npm run watch` | auto-installs on every file save (pair with `/reload all` in game) |
| `npm run open` | opens the active profile's pack folder in Explorer |
| `npm run new -- myaddon "My Addon"` | scaffolds a new addon folder with fresh UUIDs |

Two ways to get a pack into the game:

1. **Double click** `jetpack\AAA-Jetpack.mcaddon` - Minecraft imports it itself. Fails with
   "duplicate pack detected" if any other copy of the same UUIDs is already installed.
2. `npm run apply` - unpacks the source into `behavior_packs`/`resource_packs`, i.e. exactly what the
   importer would produce, so it always shows up in the world's Add-ons list. Add `-- --dev` to target
   `development_*_packs` instead (hot-reload), which on 1.26 did not surface in the picker at all.
   Either way: fully restart Minecraft afterwards.

## Where packs get enabled (this catches everyone)

- **Global Resources** (Settings > Global Resources) only exists for **resource packs** - it applies
  them to every world for you, locally. There is no global behavior pack.
- **Behavior packs are per world**: Play > pencil icon on a world > Add-ons > Behavior Packs >
  My Packs > activate `AAA Jetpack BP`. The declared dependency switches `AAA Jetpack RP` on for
  that world too. Keeping the RP enabled globally as well is fine - packs are matched by UUID.

## Multiplayer / friends on console

Bedrock lets each player's device own its own movement, so velocity impulses applied by the host are
ignored on a guest's client (symptom: guest holds sprint, nothing happens, no speed boost). The pack
now detects that automatically: if a player keeps falling while we are pushing them back up, they are
marked as a remote client and the pack switches to **status effects** instead, which the host can
apply authoritatively:

| Remote player | Effect applied |
| --- | --- |
| sprinting | `speed` amplifier 15 (fast run + fast flight direction) |
| sprinting + looking up / jump | `levitation` up to amplifier 18 (climb) |
| sprinting + looking down | none - plain fast fall |
| not sprinting | `slow_falling` (hover / cushion) |

The HUD for those players shows `(eff)` after the mode. It feels coarser than the host's impulse
controller, but it is the only channel that reaches console clients. Tune it in `config.remote`.

### Dedicated server (BDS) / Realm

There, **every** player is remote (the world is not hosted on a player's device), so set
`remote.force = "always"` in `jetpack/bp/scripts/config.js` - auto-detection also works but needs a
second of hovering first, and it would waste impulses before switching.

```
npm run bds -- --server /path/to/bedrock-server --world "Bedrock level"
```

That copies both packs into the server's `behavior_packs`/`resource_packs`, writes
`worlds/<world>/world_behavior_packs.json` + `world_resource_packs.json`, and sets
`texturepack-required=true` so clients download the resource pack. Restart the server afterwards.

Note: **Xbox cannot join a dedicated server** (consoles have no "add server" option). Xbox players
can join a Realm or a world hosted on your PC - both are also fully remote, so `force = "always"`
applies there too.

## Hot reload

Bedrock never reloads packs from disk on its own, but it has a command for it (needs cheats):

| Command | Reloads |
| --- | --- |
| `/reload` | `.mcfunction` files and Script API modules |
| `/reload all` | everything - scripts, items, recipes, textures, models; it rejoins you to the world |

So the loop is: `npm run watch` in a terminal (copies your edits in on save), then type `/reload all`
in game. Changes to a running world's *saved* data (entity state, dynamic properties) survive, but
script memory resets - that is intended.

## The jetpack addon

`AAA Jetpack` - sprint-powered jetpack. Item `jetpack:jetpack`, worn in the chest slot.

| Input | Result |
| --- | --- |
| Sprint while moving | ~23 blocks/s along your look direction |
| Sprint + look up | fast climb (~18 b/s) |
| Sprint + look down | fast dive (~27 b/s) |
| Sprint + jump | extra vertical boost |
| No sprint | normal movement, soft hover when airborne |
| Sneak | engine off (normal walking/falling) |
| Punch a mob | tow it behind you, punch again to release |

HUD in the action bar: fuel gauge, mode, and the towed mob's name/distance. Fuel is unlimited
(`INF`); set `fuel.infinite = false` in `bp/scripts/config.js` to cap it at ~36 s per tank. Fall
damage is cancelled while wearing it.

## Adding another addon

```
npm run new -- laser "Laser Rifle"
cd laser && npm run build   # (run from the workspace root instead)
```

The new folder contains `addon.json`, `bp/`, `rp/`, unique UUIDs and a hello-world script. Edit it,
then `npm run build` writes `laser\Laser-Rifle.mcaddon` next to the sources.

Keep gameplay numbers in a `config.js` inside the pack scripts (see `jetpack/bp/scripts/config.js`)
so tuning never touches logic.

## Tests and validation

`npm run validate` parses every JSON file, checks the manifest/UUID graph, verifies that every
texture, geometry, particle and lang file referenced actually exists, and that the
`@minecraft/server` version matches the installed type definitions.

`npm test` executes the real scripts against a mock API: flight modes, fuel drain/refill, fall damage
veto, tether grab/tow/release, HUD text and onboarding.

Not covered: how the model looks on the player and behaviour inside the real game runtime - for that,
enable **Settings > Creator > Content Log GUI** in Minecraft and watch for errors.
