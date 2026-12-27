import type { SystemDef } from '../../core';
import { seaNowIn } from '../spatial';
import { Mob } from './components';
import { followTide, type SeaOf } from './phases';
import { spawnSlot } from './slots';
import { spawnStateOf } from './state';

/**
 * `spawn.respawn` (pre_update, order 0): removes corpses whose `corpse_s` elapsed
 * (`spawn.mob_removed` + destroy) and spawns replacements whose `respawn_s` elapsed (M3.md §5.5).
 * Slots ascending; within a slot the corpse removal comes first. M5.1: then the corpses of slot-less
 * mobs (`spawnMobAt`) whose `corpse_s` elapsed. R2.3: a held slot (`holdRespawns`) waits, whatever its time says.
 * P3: a slot with a phase follows the tide instead (`followTide`).
 */
export const respawnSystem: SystemDef = {
  id: 'spawn.respawn',
  phase: 'pre_update',
  order: 0,
  run(ctx) {
    const { world, clock, bus } = ctx;
    const now = clock.nowMs;
    const state = spawnStateOf(world);
    const seas = new Map<string, ReturnType<SeaOf>>();
    const seaOf: SeaOf = (zoneId) => {
      let sea = seas.get(zoneId);
      if (sea === undefined) seas.set(zoneId, (sea = seaNowIn(ctx, zoneId)));
      return sea;
    };
    for (const slot of state.slots) {
      while (slot.corpses.length > 0 && (slot.corpses[0]?.removeAtMs ?? Infinity) <= now) {
        const corpse = slot.corpses.shift();
        if (!corpse) break;
        if (world.exists(corpse.entity)) {
          // M5: the corpse's own template (a named rare mob replaces the slot's base mob).
          const templateId = world.get(corpse.entity, Mob)?.templateId ?? slot.mobId;
          bus.emit('spawn.mob_removed', { entity: corpse.entity, templateId });
          world.destroyEntity(corpse.entity);
        }
      }
      if (slot.phase !== null) {
        followTide(ctx, slot, slot.phase, seaOf, state.heldSlots.has(slot.index));
        continue;
      }
      if (
        slot.entity === null &&
        slot.respawnAtMs !== null &&
        now >= slot.respawnAtMs &&
        !state.heldSlots.has(slot.index)
      ) {
        spawnSlot(ctx, slot);
      }
    }
    // M5.1: corpses of slot-less mobs (`spawnMobAt`), after the slots.
    while (
      state.looseCorpses.length > 0 &&
      (state.looseCorpses[0]?.removeAtMs ?? Infinity) <= now
    ) {
      const corpse = state.looseCorpses.shift();
      if (!corpse) break;
      if (world.exists(corpse.entity)) {
        const templateId = world.get(corpse.entity, Mob)?.templateId ?? '';
        bus.emit('spawn.mob_removed', { entity: corpse.entity, templateId });
        world.destroyEntity(corpse.entity);
      }
    }
  },
};
