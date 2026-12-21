import type { EventBus, SimContext } from '../../core';
import { Mob } from './components';
import { spawnStateOf } from './state';

/**
 * Death bookkeeping (M3.md §5.5): `vitals.died` of a mob -> `spawn.mob_killed` (killer, template
 * XP/SP), the corpse is removed after `corpse_s` and the slot respawns `respawn_s` after the death.
 * A slot mob destroyed by anyone else (not a corpse removal) also respawns after `respawn_s`.
 */
export function subscribeSpawn(bus: EventBus, ctx: SimContext): void {
  const { world, content, clock } = ctx;

  bus.on('vitals.died', ({ entity, killer, x, z }) => {
    const mob = world.exists(entity) ? world.get(entity, Mob) : undefined;
    if (!mob || !Object.hasOwn(content.mobs, mob.templateId)) return;
    const template = content.mobs[mob.templateId];
    if (!template) return;
    const now = clock.nowMs;
    const slot = spawnStateOf(world).slots[mob.slot];
    if (slot && slot.entity === entity) {
      slot.entity = null;
      slot.corpses.push({ entity, removeAtMs: now + content.balance.spawn.corpse_s * 1000 });
      slot.respawnAtMs = now + template.respawn_s * 1000;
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
    for (const slot of spawnStateOf(world).slots) {
      if (slot.entity === entity) {
        slot.entity = null;
        const template = content.mobs[slot.mobId];
        slot.respawnAtMs = clock.nowMs + (template ? template.respawn_s * 1000 : 0);
      }
      const corpse = slot.corpses.findIndex((c) => c.entity === entity);
      if (corpse >= 0) slot.corpses.splice(corpse, 1);
    }
  });
}
