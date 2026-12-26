import { MODE } from "./physics.js";
import { CONFIG } from "./config.js";

const S = "\u00a7"; // section sign, kept as an escape so the source stays ASCII
const BAR_FULL = "\u2588";
const BAR_EMPTY = "\u2591";
const CELLS = 10;

const LABELS = {
  [MODE.BOOST]: `${S}eBOOST`,
  [MODE.HOVER]: `${S}bHOLD`,
  [MODE.DRY]: `${S}cNO FUEL`,
  [MODE.IDLE]: `${S}7IDLE`,
  [MODE.OFF]: `${S}7OFF`,
};

// Pure text builder so it can be asserted on in tests.
export function buildHudText({
  fuel,
  fuelMax = 100,
  mode = MODE.IDLE,
  tetherName,
  tetherDistance,
  fuelInfinite = false,
  remoteMode = false,
}) {
  let bar;
  let reading;
  if (fuelInfinite) {
    bar = `${S}b${BAR_FULL.repeat(CELLS)}`;
    reading = `${S}bINF`;
  } else {
    const ratio = Math.max(0, Math.min(1, fuel / fuelMax));
    const filled = Math.round(ratio * CELLS);
    const color = ratio > 0.5 ? `${S}a` : ratio > 0.2 ? `${S}e` : `${S}c`;
    bar = `${color}${BAR_FULL.repeat(filled)}${S}8${BAR_EMPTY.repeat(CELLS - filled)}`;
    reading = `${color}${Math.round(ratio * 100)}%`;
  }

  let text = `${S}bJET ${S}8[${bar}${S}8] ${reading}  ${LABELS[mode] ?? mode}`;
  if (remoteMode) text += ` ${S}8(eff)`;
  if (tetherName) {
    text += `  ${S}d>> ${tetherName} ${S}8(${Math.round(tetherDistance)}m)`;
  }
  return text;
}

export function renderHud(player, info, tow) {
  if (CONFIG.hud && CONFIG.hud.enabled === false) return;
  if (!info || !info.equipped) return;
  player.onScreenDisplay.setActionBar(
    buildHudText({
      fuel: info.fuel,
      mode: info.mode,
      fuelInfinite: CONFIG.fuel.infinite === true,
      remoteMode: info.remote === true,
      tetherName: tow?.name,
      tetherDistance: tow?.distance,
    }),
  );
}
