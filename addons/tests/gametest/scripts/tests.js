import { LookDuration, register } from "@minecraft/server-gametest";
import { EquipmentSlot, GameMode, ItemStack } from "@minecraft/server";

const SURVIVAL = GameMode.Survival;

// ---------------------------------------------------------------------------
// In-game regression suite for the AAA Utils pack. Run from the test world:
//   gametest run utils:jetpack_hover_holds
// The Node harness (tests/gametest-run.mjs) boots a throwaway BDS, deploys the
// real AAA Utils BP plus this pack, runs every test and parses the console.
//
// The arena structure (tests/gametest/structures/arena.mcstructure, regenerate
// with tests/make-structure.mjs) is 11 x 90 x 11 of air with a stone floor at
// y = 0. Positions below are relative to the test origin.
// ---------------------------------------------------------------------------

const ARENA = "utils:arena";
const JETPACK = "utils:jetpack";
const OMNITOOL = "utils:omnitool";

function spawnWithJetpack(test, y) {
  const sim = test.spawnSimulatedPlayer({ x: 5, y, z: 2 }, "utils_tester", SURVIVAL);
  const equippable = sim.getComponent("minecraft:equippable");
  equippable.setEquipment(EquipmentSlot.Chest, new ItemStack(JETPACK, 1));
  return sim;
}

function horizontalDistance(from, to) {
  return Math.hypot(to.x - from.x, to.z - from.z);
}

// 1. Hover: airborne, no sprint -> the pack holds altitude instead of falling.
register("utils", "jetpack_hover_holds", (test) => {
  const sim = spawnWithJetpack(test, 40);
  const start = { ...sim.location };
  test.idle(40).then(() => {
    const fall = start.y - sim.location.y;
    test.assert(fall < 3, `hover should hold altitude, fell ${fall.toFixed(2)} blocks in 2s`);
    sim.disconnect();
    test.succeed();
  });
}).structureName(ARENA).maxTicks(200);

// 2. No sprint: walking forward in the air must NOT trigger boost flight.
//    Regression guard for "the pack only engages on sprint".
register("utils", "jetpack_no_sprint_no_boost", (test) => {
  const sim = spawnWithJetpack(test, 60);
  const start = { ...sim.location };
  sim.moveRelative(0, 1); // push the stick forward, no sprint
  test.idle(30).then(() => {
    sim.stopMoving();
    const moved = horizontalDistance(start, sim.location);
    test.assert(moved < 6, `walking forward without sprint boosted ${moved.toFixed(2)} blocks in 1.5s`);
    sim.disconnect();
    test.succeed();
  });
}).structureName(ARENA).maxTicks(200);

// 3. Sprint: sprinting forward in the air IS boost flight (~27 blocks/s).
register("utils", "jetpack_sprint_boosts", (test) => {
  const sim = spawnWithJetpack(test, 60);
  sim.isSprinting = true;
  sim.moveRelative(0, 1);
  const start = { ...sim.location };
  test.idle(30).then(() => {
    sim.stopMoving();
    const moved = horizontalDistance(start, sim.location);
    test.assert(moved > 10, `sprint flight should cover ground, only moved ${moved.toFixed(2)} blocks in 1.5s`);
    sim.disconnect();
    test.succeed();
  });
}).structureName(ARENA).maxTicks(200);

// 4. On the ground, walking (not sprinting) must not launch the player.
register("utils", "jetpack_grounded_walk_stays_grounded", (test) => {
  const sim = spawnWithJetpack(test, 2);
  test.idle(20).then(() => {
    const startY = sim.location.y;
    sim.moveRelative(0, 0.6);
    return test.idle(25).then(() => {
      sim.stopMoving();
      test.assert(
        Math.abs(sim.location.y - startY) < 1.2,
        `walking on the ground should not lift the player (dy ${(sim.location.y - startY).toFixed(2)})`,
      );
    });
  }).then(() => {
    sim.disconnect();
    test.succeed();
  });
}).structureName(ARENA).maxTicks(200);

// 5. Omnitool: right-click replaces the 5x5 face (instant-mine path).
register("utils", "omnitool_instant_mines_5x5", (test) => {
  const sim = test.spawnSimulatedPlayer({ x: 5, y: 2, z: 2 }, "utils_tool_tester", SURVIVAL);
  // Fill a 5x5x5 block of stone around the target so the test does not depend on
  // which plane the simulated player's look direction picks: any of the three
  // orientations should clear exactly one 5x5 slice of it.
  for (let dx = -2; dx <= 2; dx++) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dz = -2; dz <= 2; dz++) {
        test.setBlockType("minecraft:stone", { x: 5 + dx, y: 3 + dy, z: 5 + dz });
      }
    }
  }
  const equippable = sim.getComponent("minecraft:equippable");
  equippable.setEquipment(EquipmentSlot.Mainhand, new ItemStack(OMNITOOL, 1));
  sim.lookAtBlock({ x: 5, y: 3, z: 5 });
  test.idle(10).then(() => {
    // Break the wall block with the omnitool equipped: the pack's break handler
    // should remove the rest of the 5x5 face around it.
    sim.breakBlock({ x: 5, y: 3, z: 5 });
    return test.idle(20);
  }).then(() => {
    // Orientation of the 5x5 depends on where the simulated player ends up
    // looking, so assert on the effect (an area, not a single block) instead of
    // on one fixed corner.
    let cleared = 0;
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dz = -2; dz <= 2; dz++) {
          if (test.getBlock({ x: 5 + dx, y: 3 + dy, z: 5 + dz }).typeId === "minecraft:air") cleared++;
        }
      }
    }
    const centre = test.getBlock({ x: 5, y: 3, z: 5 }).typeId;
    test.assert(centre === "minecraft:air", `omnitool should clear the centre block, it is ${centre}`);
    test.assert(cleared >= 25, `omnitool should clear a whole 5x5 face, only ${cleared} of 25 blocks went`);
    sim.disconnect();
    test.succeed();
  });
}).structureName(ARENA).maxTicks(200);

// ---------------------------------------------------------------- builder
register("utils", "builder_preview_and_build", (test) => {
  const sim = test.spawnSimulatedPlayer({ x: 5, y: 2, z: 2 }, "utils_builder", SURVIVAL);
  const equippable = sim.getComponent("minecraft:equippable");
  sim.setItem(new ItemStack("utils:buildtool", 1), 0, true);
  sim.lookAtBlock({ x: 5, y: 0, z: 6 }, LookDuration.Instant);
  test.idle(5).then(() => {
    // right-click = one menu step, which must also draw the ghost preview
    sim.useItemInSlot(0);
    return test.idle(10);
  }).then(() => {
    let preview = 0;
    for (let x = 0; x <= 10; x++) {
      for (let z = 0; z <= 10; z++) {
        for (let y = 0; y <= 6; y++) {
          try {
            if (test.getBlock({ x, y, z }).typeId === "minecraft:white_stained_glass") preview++;
          } catch {
            /* outside the arena */
          }
        }
      }
    }
    test.assert(preview > 0, `right-clicking the builder should place a ghost preview (found ${preview})`);
    sim.disconnect();
    test.succeed();
  });
}).structureName(ARENA).maxTicks(400);
// ---------------------------------------------------------------- builder dialogue menu
register("utils", "builder_dialogue_opens", (test) => {
  const sim = test.spawnSimulatedPlayer({ x: 5, y: 2, z: 2 }, "utils_dlg", SURVIVAL);
  test.idle(5).then(() => {
    const dim = test.getDimension();
    const npc = dim.spawnEntity("minecraft:npc", test.worldBlockLocation({ x: 5, y: 30, z: 5 }));
    test.assert(!!npc, "an npc entity should be summonable");
    const res = dim.runCommand(`dialogue open @e[type=npc,c=1] "${sim.name}" utils:builder`);
    test.assert(res.successCount > 0, `dialogue open should succeed (successCount=${res.successCount})`);
    sim.disconnect();
    test.succeed();
  });
}).structureName(ARENA).maxTicks(200);