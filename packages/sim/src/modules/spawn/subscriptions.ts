import type { EventBus, SimContext } from '../../core';
import { Mob } from './components';
import { spawnStateOf } from './state';

/**
 * Death bookkeeping (M3.md §5.5): `vitals.died` of a mob -> `spawn.mob_killed` (killer, template
 * XP/SP), the corpse is removed after `corpse_s` and the slot respawns `respawn_s` after the death.
 * A slot mob destroyed by anyone else (not a corpse removal) also respawns after `respawn_s`.
 * M5.1: a slot-less mob (`spawnMobAt`) leaves a loose corpse (removed after `corpse_s`, never
 * respawned).
 */
export function subscribeSpawn(bus: EventBus, ctx: SimContext): void {
  const { world, content, clock } = ctx;

  bus.on('vitals.died', ({ entity, killer, x, z }) => {
    const mob = world.exists(entity) ? world.get(entity, Mob) : undefined;
    if (!mob || !Object.hasOwn(content.mobs, mob.templateId)) return;
    const template = content.mobs[mob.templateId];
    if (!template) return;
    const now = clock.nowMs;
    const state = spawnStateOf(world);
    const removeAtMs = now + content.balance.spawn.corpse_s * 1000;
    const slot = mob.slot >= 0 ? state.slots[mob.slot] : undefined;
    if (slot && slot.entity === entity) {
      slot.entity = null;
      slot.corpses.push({ entity, removeAtMs });
      slot.respawnAtMs = slot.phase === null ? now + template.respawn_s * 1000 : null;
    } else if (mob.slot < 0) {
      // M5.1: a slot-less mob (`spawnMobAt`) never respawns; only its corpse is removed later.
      state.looseCorpses.push({ entity, removeAtMs });
    }
    bus.emit('spawn.mob_killed', {
      entity,
      templateId: template.id,
      killer,
      x,
      z,
      xp: template.xp,
      sp: template.sp,
    });
  });

  bus.on('entity.destroyed', ({ entity }) => {
    const state = spawnStateOf(world);
    const loose = state.looseCorpses.findIndex((c) => c.entity === entity);
    if (loose >= 0) state.looseCorpses.splice(loose, 1);
    for (const slot of state.slots) {
      if (slot.entity === entity) {
        slot.entity = null;
        if (slot.phase !== null) continue; // P3: the next tide brings it
        // M5: the respawn delay of the mob that was destroyed (a rare template may differ).
        const templateId = slot.templateId ?? slot.mobId;
        const template = Object.hasOwn(content.mobs, templateId)
          ? content.mobs[templateId]
          : undefined;
        slot.respawnAtMs = clock.nowMs + (template ? template.respawn_s * 1000 : 0);
      }
      const corpse = slot.corpses.findIndex((c) => c.entity === entity);
      if (corpse >= 0) slot.corpses.splice(corpse, 1);
    }
  });
}
