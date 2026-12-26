import { EquipmentSlot, system, world } from "@minecraft/server";
import { CONFIG, IDS } from "./config.js";

// ---------------------------------------------------------------------------
// Lava-Proof Boots
//   - while worn on the feet: Fire Resistance (lava, fire, magma do nothing)
//     and Speed (super speed).
//   - slide: while airborne after a running jump, press sneak (crouch); when you
//     touch the ground the boots launch you forward along your facing with a
//     short speed burst, cloud particles and a sound.
// ---------------------------------------------------------------------------

function wearingBoots(player) {
  try {
    const equippable = player.getComponent("minecraft:equippable");
    if (!equippable) return false;
    return equippable.getEquipment(EquipmentSlot.Feet)?.typeId === IDS.lavaBoots;
  } catch {
    return false;
  }
}

function tickBoots() {
  for (const player of world.getAllPlayers()) {
    try {
      if (!wearingBoots(player)) continue;
      const fire = player.getEffect("fire_resistance");
      if (!fire || fire.duration < CONFIG.lavaBoots.refreshBelowTicks) {
        player.addEffect("fire_resistance", CONFIG.lavaBoots.durationTicks, {
          amplifier: 0,
          showParticles: false,
          showIcon: true,
        });
      }
      const speed = player.getEffect("speed");
      if (!speed || speed.duration < CONFIG.lavaBoots.refreshBelowTicks) {
        player.addEffect("speed", CONFIG.lavaBoots.durationTicks, {
          amplifier: CONFIG.lavaBoots.speedAmp,
          showParticles: false,
          showIcon: true,
        });
      }
      // Saturation keeps the hunger bar full so sprinting never gets disabled
      // (sprint is locked out below 6 hunger points).
      const sat = player.getEffect("saturation");
      if (!sat || sat.duration < CONFIG.lavaBoots.refreshBelowTicks) {
        player.addEffect("saturation", CONFIG.lavaBoots.saturationTicks, {
          amplifier: CONFIG.lavaBoots.saturationAmp,
          showParticles: false,
          showIcon: false,
        });
      }
      const boost = player.getEffect("jump_boost");
      if (!boost || boost.duration < CONFIG.lavaBoots.refreshBelowTicks) {
        player.addEffect("jump_boost", CONFIG.lavaBoots.durationTicks, {
          amplifier: CONFIG.lavaBoots.jumpBoostAmp,
          showParticles: false,
          showIcon: true,
        });
      }
    } catch {
      /* ignore */
    }
  }
}

const slideState = new Map(); // playerId -> { pending, lastSprint, cooldown }

function slideStateOf(id) {
  let s = slideState.get(id);
  if (!s) {
    s = { pending: false, lastSprint: -999, cooldown: 0, slideTicks: 0, dirX: 0, dirZ: 1 };
    slideState.set(id, s);
  }
  return s;
}

function tickSlide() {
  const tick = system.currentTick;
  const cfg = CONFIG.slide;
  for (const player of world.getAllPlayers()) {
    try {
      if (!wearingBoots(player)) {
        slideState.delete(player.id);
        continue;
      }
      const s = slideStateOf(player.id);
      s.cooldown = Math.max(0, s.cooldown - 1);
      if (player.isSprinting) s.lastSprint = tick;

      if (!player.isOnGround) {
        // Airborne: sprinting recently + crouch pressed -> get ready to slide
        if (player.isSneaking && tick - s.lastSprint <= cfg.sprintMemoryTicks) {
          s.pending = true;
        }
        continue;
      }

      // Sustained slide: a single knockback gets eaten by ground friction in a
      // tick or two, so keep pushing along the same direction for a few ticks.
      if (s.slideTicks > 0) {
        if (player.isOnGround) {
          s.slideTicks--;
          try {
            // Servo to a constant speed along the slide direction: push only the
            // missing amount each tick, so friction never slows it and nothing
            // overshoots (that was the slow-down / speed-up pulsing).
            const v = player.getVelocity();
            const along = v.x * s.dirX + v.z * s.dirZ;
            const need = Math.max(0, Math.min(cfg.slideSpeed - along, cfg.maxPerTick));
            if (need > 0.01) {
              player.applyKnockback({ x: s.dirX * need, z: s.dirZ * need }, 0);
            }
          } catch {
            /* ignore */
          }
          try {
            if (s.slideTicks % 2 === 0) {
              player.dimension.spawnParticle("minecraft:basic_smoke_particle", {
                x: player.location.x,
                y: player.location.y + 0.1,
                z: player.location.z,
              });
            }
          } catch {
            /* ignore */
          }
        } else {
          s.slideTicks = 0;
        }
      }

      // Landed with a crouch-armed slide
      if (s.pending && s.cooldown === 0) {
        s.pending = false;
        s.cooldown = cfg.cooldownTicks;
        const view = player.getViewDirection();
        const len = Math.hypot(view.x, view.z);
        if (len > 0.01) {
          s.dirX = view.x / len;
          s.dirZ = view.z / len;
          s.slideTicks = cfg.slideTicks;
          try {
            player.addEffect("speed", cfg.burstTicks, { amplifier: cfg.burstAmp, showParticles: false });
            player.playSound("mob.ravager.step", { volume: 0.8, pitch: 1.4 });
          } catch {
            /* ignore */
          }
        }
      } else if (s.pending) {
        s.pending = false;
      }
    } catch {
      /* ignore */
    }
  }
}

export function initLavaBoots() {
  system.runInterval(tickBoots, CONFIG.lavaBoots.checkTicks);
  system.runInterval(tickSlide, 1);
}
