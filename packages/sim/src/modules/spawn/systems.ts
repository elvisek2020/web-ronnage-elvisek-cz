import type { SystemDef } from '../../core';
import { spawnSlot } from './slots';
import { spawnStateOf } from './state';

/**
 * `spawn.respawn` (pre_update, order 0): removes corpses whose `corpse_s` elapsed
 * (`spawn.mob_removed` + destroy) and spawns replacements whose `respawn_s` elapsed (M3.md §5.5).
 * Slots ascending; within a slot the corpse removal comes first.
 */
export const respawnSystem: SystemDef = {
  id: 'spawn.respawn',
  phase: 'pre_update',
  order: 0,
  run(ctx) {
    const { world, clock, bus } = ctx;
    const now = clock.nowMs;
    for (const slot of spawnStateOf(world).slots) {
      while (slot.corpses.length > 0 && (slot.corpses[0]?.removeAtMs ?? Infinity) <= now) {
        const corpse = slot.corpses.shift();
        if (!corpse) break;
        if (world.exists(corpse.entity)) {
          bus.emit('spawn.mob_removed', { entity: corpse.entity, templateId: slot.mobId });
          world.destroyEntity(corpse.entity);
        }
      }
      if (slot.entity === null && slot.respawnAtMs !== null && now >= slot.respawnAtMs) {
        spawnSlot(ctx, slot);
      }
    }
  },
};
