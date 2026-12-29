# Credits and third party assets

## Chest-UI (JSON-UI chest form layout)

The files below are adapted from **Chest-UI** by Herobrine64 & LeGend077
(originally created by LeGend077), licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

- `utils/rp/ui/server_form.json`
- `utils/rp/ui/chest_server_form.json`
- `utils/rp/ui/chest_inventory_system.json`
- `utils/rp/ui/_global_variables.json` (trimmed: only the 54 slot layout enabled, furnace panel off)
- `utils/rp/ui/_ui_defs.json` (trimmed: chest layouts only)
- `utils/rp/textures/ui/item_background.{png,json}` and `d_b.*`, `d_g.*` (slot / arrow / durability textures)
- the button label encoding (`stack#NNdur#NN§r` + name + lore, texture path as the button
  icon) implemented in `utils/bp/scripts/chestform.js`

Source: https://github.com/Herobrine643928/Chest-UI

Changes made for AAA Utils: only the 54 slot chest layout and the inventory section
are enabled, the furnace panels are removed, and the form builder is a small
in-house class (`ChestForm`) instead of the original `ChestFormData`.
