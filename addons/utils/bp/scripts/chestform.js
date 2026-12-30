// Chest-style form panel.
//
// Bedrock script forms only draw lists of big buttons, so the chest look has to
// come from the UI layer: the JSON-UI in utils/rp/ui replaces the form panel
// with a real chest screen (9 wide slot grid, item icons, stack numbers, name
// on hover). A form opts in by starting its title with the hidden size marker
// (e.g. "§c§h§e§s§t§5§4§r") and encoding each button the way that UI reads it:
//
//   label = "stack#NNdur#NN§r" + name (+ "\n" + lore lines)
//   icon  = "textures/..."  (raw texture path)
//
// The UI files and the label encoding follow Chest-UI by Herobrine64 and
// LeGend077 (CC BY 4.0) - see docs/CREDITS.md.
import { ActionFormData } from "@minecraft/server-ui";

// 76 slots: 60 item slots (12 x 5), a 10 button sidebar (groups + Settings,
// 60..69) and a 5 button control row (70..74). 66 = 60 slots + 6 buttons.
// 54 (6 rows of 9) and 27 (3 rows of 9) are the stock chest layouts.
const MARK = {
  27: "\u00a7c\u00a7h\u00a7e\u00a7s\u00a7t\u00a72\u00a77\u00a7r",
  54: "\u00a7c\u00a7h\u00a7e\u00a7s\u00a7t\u00a75\u00a74\u00a7r",
  66: "\u00a7c\u00a7h\u00a7e\u00a7s\u00a7t\u00a76\u00a76\u00a7r",
  76: "\u00a7c\u00a7h\u00a7e\u00a7s\u00a7t\u00a77\u00a76\u00a7r",
};

const BLANK = "textures/ui/bp_blank.png";
const two = (n) => String(n).padStart(2, "0");

export class ChestForm {
  constructor(size = 54, title = "") {
    this.size = MARK[size] ? size : 54;
    this.titleText = String(title ?? "");
    this.slots = Array.from({ length: this.size }, () => ({ label: "", icon: undefined }));
  }

  title(text) {
    this.titleText = String(text ?? "");
    return this;
  }

  /**
   * Fill slot `i`.
   * { name, lore[], texture, stack (1-99, shown in the corner), durability (0-99) }
   * No texture leaves the slot empty.
   */
  slot(i, opts = {}) {
    if (!Number.isInteger(i) || i < 0 || i >= this.size) return this;
    const { name = "", lore = [], texture, stack = 1, durability = 0 } = opts;
    if (!texture) {
      this.slots[i] = { label: "", icon: undefined };
      return this;
    }
    const stackText = two(Math.min(Math.max(Math.round(Number(stack) || 1), 1), 99));
    const durText = two(Math.min(Math.max(Math.round(Number(durability) || 0), 0), 99));
    let label = `stack#${stackText}dur#${durText}\u00a7r${name}\u00a7r`;
    for (const line of lore) label += `\n${line}`;
    this.slots[i] = { label, icon: String(texture) || BLANK };
    return this;
  }

  /**
   * A plain text button in slot `i` (the 66 layout draws slots 60..65 as real
   * buttons instead of item slots).
   */
  button(i, text) {
    if (!Number.isInteger(i) || i < 0 || i >= this.size) return this;
    this.slots[i] = { label: String(text ?? ""), icon: undefined, plain: true };
    return this;
  }

  /** Empty every slot (used when redrawing on the same instance). */
  clear() {
    this.slots = Array.from({ length: this.size }, () => ({ label: "", icon: undefined }));
    return this;
  }

  /**
   * Append the player's own 36 container slots as buttons after the layout's
   * slots: 66 -> button 66..101, 76 -> button 76..111. The 76 JSON-UI draws
   * buttons 76..111 as clickable cells in the inventory (85..111, main
   * inventory slots 9..35) and hotbar (76..84, slots 0..8) rows, so a click
   * comes back as selection 76 + container slot index.
   */
  inventory(player, { icon, name }) {
    if (this.size < 66) return this;
    try {
      const container =
        player.getComponent("minecraft:inventory")?.container ?? player.getComponent("inventory")?.container;
      if (!container) return this;
      const list = [];
      for (let i = 0; i < container.size; i++) {
        const item = container.getItem(i);
        if (!item) {
          list.push({ label: " ", icon: undefined });
          continue;
        }
        const amount = two(Math.min(Math.max(item.amount || 1, 1), 99));
        const label = `stack#${amount}dur#00\u00a7r${name(item.typeId)}\u00a7r`;
        list.push({ label, icon: icon(item.typeId) });
      }
      this.extra = list;
    } catch {
      /* ignore */
    }
    return this;
  }

  show(player) {
    const form = new ActionFormData().title(`${MARK[this.size]}${this.titleText}`);
    for (const s of this.slots) form.button(s.label || " ", s.icon);
    for (const s of this.extra ?? []) form.button(s.label || " ", s.icon);
    return form.show(player);
  }
}
