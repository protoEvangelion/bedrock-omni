# AAA Utils

One pack, four things, all in the `utils:` namespace:

| Item | Id |
| --- | --- |
| Aether MK2 jetpack | `utils:jetpack` |
| Aether Omnitool | `utils:omnitool` |
| Road Tool | `utils:roadtool` |
| Void Chest | `utils:voidchest` |

Old `jetpack:jetpack` items are migrated to `utils:jetpack` automatically when a player joins.

Double-click **AAA-Jetpack.mcaddon** to install, then activate **AAA Jetpack BP** in a world's
Add-ons list (the resource pack comes with it via the dependency). Give yourself the item:

```
/give @s utils:jetpack
```

Wear it in the **chestplate** slot.

## Controls

| Input | Result |
| --- | --- |
| Sprint while moving | ~23 blocks/s along your look direction |
| Sprint + look up | fast climb (~18 blocks/s) |
| Sprint + look down | fast dive (~27 blocks/s) |
| Sprint + jump | extra vertical boost |
| Sprint on the ground | fast ground dash, no accidental takeoff |
| No sprint | normal movement, soft hover when airborne |
| Sneak | engine off while held, normal walking and falling |
| `/scriptevent jetpack:off` | engine switch: pack fully off (no thrust, no hover, no effects) until `jetpack:on` |
| Punch a mob | tow it; punch again to release |

The action bar shows `JET [########--] 84% BOOST`, and `>> Cow (6m)` when you are towing something.
Fuel is unlimited by default (the gauge reads `INF`). To bring the tank back, set
`fuel.infinite = false` in `bp/scripts/config.js` - you then get about 36 s of boost per tank,
refilling in about 12 s while standing on the ground. Fall
damage is ignored while the pack is worn.

## Aether Omnitool

Pickaxe, shovel and axe in one, and every block digs at the same (one hit) speed - the item's
`minecraft:digger` component covers the stone/metal/wood/dirt/sand/gravel/grass/plant/leaves tag
families at speed 200, plus explicit obsidian/ancient debris entries at 600.

| Input | Result |
| --- | --- |
| Mine a block | the **5x5 face** around it is removed too, oriented by where you look |
| Mine the block above your head (look up) | a horizontal 5x5 square |
| Mine a log | the **whole tree** is felled: connected logs plus the canopy touching them |
| Sneak while mining | precision mode: one block only, no area, no felling |

How it works: the block you hit is broken by vanilla mining, then the script removes the rest with
`setblock <x> <y> <z> air destroy`, which drops loot through the normal loot tables (cobblestone from
stone, saplings from leaves, and so on) - no manual item spawning. Protected blocks (bedrock,
barrier, command/structure blocks, portals, border blocks) are never touched, and air/liquid is
skipped. Each extra block costs 1 durability; at 0 the tool breaks like any other item.

Caps live in `bp/scripts/config.js` under `tool.*`: `areaSize` (5), `maxBlocks` (64),
`fellTrees`, `treeLimits.maxLogs` (400), `treeLimits.maxLeaves` (900), `durabilityPerBlock` (1).

### Engine switch

There is no chat event in this API version, so the switch is a scriptevent:

| Command | Effect |
| --- | --- |
| `/scriptevent jetpack:off` | off for the player who ran it |
| `/scriptevent jetpack:on` | back on |
| `/scriptevent jetpack:toggle` | flip it |
| `/scriptevent jetpack:off Steve` | off for one named player |
| `scriptevent jetpack:off` (server console, no name) | everyone online |

The state is stored per player in the `jp_on` dynamic property, so it survives rejoining, and the
HUD reads `OFF` while the pack is switched off. Ground handling also latches "on ground" for 3 ticks
(`hover.groundLatchTicks`), because a single flickering `isOnGround` tick used to engage the hover
servo and lift a walking player a few pixels.

## Road Tool

**Hit a block** (left-click) with it in hand and it clears **5 wide x 50 long x 1 tall** at the Y
level of that block: 2 blocks to your left, your column, 2 to your right, running 50 blocks forward
along the nearest horizontal axis you are facing. Right-click does the same thing anchored on the
block you used. Sneak disables it so you can still mine normally.

- One `fill ... air` command per hit, so it lands in one tick and costs nothing
- `pave: true` in `config.js` lays `paveBlock` (default `smooth_stone`) instead of air
- The tool also mines at one-hit speed on any block (`minecraft:digger`), so the block you hit pops
  instantly

Config: `tool.road` -> `length` (50), `width` (5), `pave` (false), `paveBlock`, `durabilityPerUse` (1).

## Void Chest

A dark purple block that eats dropped items. Place it, throw items at it, they are gone -
`random.pop` plus a puff of end-chest particles for feedback.

Why not a real container: in this game build a **custom block cannot have storage**. Adding
`minecraft:inventory` to the block JSON fails with
`child 'minecraft:inventory' not valid here` (it is an entity component), and there is no event for
"item inserted into container". So the chest is a proximity vacuum instead: every 5 ticks it removes
`minecraft:item` entities within 1.4 blocks of each tracked chest. Chest positions are stored in the
world dynamic property `ut_voidchests`, so they survive restarts.

## Crafting

Jetpack:

```
I B I
B E B      I = iron ingot, B = blaze rod, E = elytra
I I I
```

Omnitool:

```
D N D
I S I      D = diamond, N = netherite ingot, I = iron ingot, S = stick
. S .
```

## How flight is delivered (read this before "fixing" the shake)

Two paths, picked per player automatically:

1. **Impulse servo (normal).** Every tick the script computes the small nudge needed to reach the
   wanted velocity and sends it with `player.applyKnockback(...)`. Physics (gravity, drag,
   collision) stays on the client, so this is the smooth one and it holds altitude well because
   the target velocity is tiny (`hover.sinkRate`, -0.06 blocks/tick).
2. **Effect fallback.** On a dedicated server a guest's device owns its own position and may ignore
   the impulse. When a player keeps falling far below the commanded sink rate for
   `remote.detectAfterTicks`, that one player is flipped to status effects.

The rule for the fallback is **steady state**: exactly one effect stays applied for the whole
regime (levitation while climbing, `slow_falling` while hovering, nothing while diving). Never
add/remove an effect on a duty cycle - the old "pulse levitation every 3 ticks" altitude hold is
what made the world appear to shift a few pixels 20 times a second. There is no altitude lock in
the fallback; a drift-free hold is not possible with effects.

`/ability ... mayfly true` would be the ideal lever (native flight, zero jitter) but that command
**does not exist on BDS 1.26** - verified with the console: `Unknown command: ability`.

## Tweaking

All numbers live in `bp/scripts/config.js`: `boost.speed`, `boost.jumpKick`, `hover.sinkRate`,
`remote.*`, `fallback.*`, `fuel.*`, `tether.*`. Redeploy to the dedicated server with
`powershell -File C:\Users\jaycg\bds\sync-addon.ps1` (it stops the server through the control
panel, mirrors both packs into `worlds/myworld`, rewrites the pack registries, rebuilds the
`.mcaddon` and restarts).

## Files

- `bp/` behavior pack: item definition, recipe, script logic, manifests
- `rp/` resource pack: 3D jetpack model, textures, particles, attachable binding
- `bp/scripts/physics.js` - pure flight/tether math (unit tested, no Minecraft imports)
- `bp/scripts/main.js` - event wiring and the 20 Hz control loop
