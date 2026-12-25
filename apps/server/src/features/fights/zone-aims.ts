/**
 * Whom a creature fights while it casts (R2.1), server side. A cast stops its auto-attack, and the room projects only that
 * (`MobState.targetId`): without this the creature would fight nobody for the length of every mark, and `T`, `Tab`, the next
 * attacker and the bots would pass it by.
 */
import { autoAttackTargetOf, Casting, type EntityId, Mob } from '@ronnage/sim';
import { mobKey } from '@ronnage/protocol';
import type { RoomSurface } from '../../rooms/host/room-host';

export class ZoneAims {
  /** Creatures that cast now, or did a step ago. */
  private readonly casters = new Set<EntityId>();

  constructor(private readonly room: Pick<RoomSurface, 'sim' | 'state'>) {}

  subscribe(): void {
    const { bus, world } = this.room.sim;
    bus.on('skills.cast_started', ({ entity }) => {
      if (world.has(entity, Mob)) this.casters.add(entity);
    });
  }

  /** Behind the projection of the room, which writes only what changed for it: the end of a cast is written here, too. */
  afterStep(): void {
    const { sim, state } = this.room;
    for (const entity of this.casters) {
      const casting = sim.world.exists(entity) ? sim.world.get(entity, Casting) : undefined;
      if (!casting) this.casters.delete(entity);
      const enemy = casting ? casting.resumeAttack : autoAttackTargetOf(sim.world, entity);
      const mob = state.mobs.get(mobKey(entity));
      if (mob && mob.targetId !== (enemy ?? 0)) mob.targetId = enemy ?? 0;
    }
  }
}
