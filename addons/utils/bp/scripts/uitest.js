import { system, world } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";

// ---------------------------------------------------------------------------
// server-ui A/B test helper (temporary): /scriptevent utils:uitest
// Opens a root ActionFormData with an icon button -> submenu, and a button ->
// ModalFormData with a text field and a dropdown. Proves the three features the
// inventory box needs: forms open on a console, icons render, modals type.
// ---------------------------------------------------------------------------

async function root(player) {
  const form = new ActionFormData()
    .title("UI Test")
    .body("server-ui is loaded and working.")
    .button("Wood grouping", "textures/items/diamond")
    .button("Create group (modal)")
    .button("Close");
  const res = await form.show(player);
  if (res.canceled || res.selection === 2) return;
  if (res.selection === 0) return submenu(player);
  if (res.selection === 1) return modal(player);
}

async function submenu(player) {
  const form = new ActionFormData()
    .title("Group: Wood")
    .body("3 stacks in this group")
    .button("Oak Log x64", "textures/blocks/log_oak")
    .button("Spruce Log x12", "textures/blocks/log_spruce")
    .button("Back");
  const res = await form.show(player);
  if (res.canceled || res.selection === 2) return root(player);
  player.sendMessage(`\u00a7aTapped button ${res.selection}`);
  return submenu(player);
}

async function modal(player) {
  const form = new ModalFormData()
    .title("Create group")
    .textField("Group name", "e.g. Ores")
    .dropdown("Base rule", ["Custom", "Wood", "Gems", "Ores", "Food", "Mob drops"], 0)
    .toggle("Collector accepts only this group", false);
  const res = await form.show(player);
  if (res.canceled) return root(player);
  const values = res.formValues ?? [];
  player.sendMessage(`\u00a7aModal result: name="${values[0]}" preset=${values[1]} only=${values[2]}`);
  return root(player);
}

export function openBoxMenu(player) {
  system.run(() => {
    root(player).catch((err) => console.warn(`[uitest] form failed: ${err}`));
  });
}

export function initUiTest() {
  system.afterEvents.scriptEventReceive.subscribe((event) => {
    try {
      if (event.id !== "utils:uitest") return;
      const player = event.initiator?.typeId === "minecraft:player" ? event.initiator : world.getAllPlayers()[0];
      if (!player) {
        console.warn("[uitest] no player online");
        return;
      }
      console.log(`[uitest] opening root form for ${player.name}`);
      system.run(() => {
        root(player).catch((err) => console.warn(`[uitest] form failed: ${err}`));
      });
    } catch (err) {
      console.warn(`[uitest] failed: ${err}`);
    }
  });
}
