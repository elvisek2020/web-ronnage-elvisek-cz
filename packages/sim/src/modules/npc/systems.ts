import type { EntityId, SimContext, SystemDef } from '../../core';
import { isMoving, MovePath, stopMoving } from '../movement';
import { isInCombat } from '../vitals';
import { NpcApproach, NpcSession } from './components';
import { closeSession, distanceToNpc, openSession, placementFor, planApproach } from './helpers';
import { NPC_ERRORS, NPC_MODULE_ID, type NpcError } from './types';

/** One tick of a walk to an NPC. */
function approach(ctx: SimContext, entity: EntityId): void {
  const { world, content, clock, bus } = ctx;
  const { npcId, seq, retryUntilMs } = world.require(entity, NpcApproach);
  const failed = (reason: NpcError): void => {
    world.remove(entity, NpcApproach);
    if (world.get(entity, MovePath)?.by === NPC_MODULE_ID) stopMoving(ctx, entity, 'halted');
    bus.emit('npc.approach_failed', { entity, npcId, reason, seq });
  };
  const npc = placementFor(ctx, entity, npcId);
  if (!npc) return failed(NPC_ERRORS.not_found);
  if (distanceToNpc(ctx, entity, npc) <= content.balance.npc.talk_range_m) {
    // Death, travel, sitting and every other own intent dropped the approach by their events.
    if (isInCombat(ctx, entity)) return failed(NPC_ERRORS.in_combat);
    const error = openSession(ctx, entity, npc);
    if (error) failed(error);
    return;
  }
  if (retryUntilMs !== null) {
    const planned = planApproach(ctx, entity, npc, seq);
    if (planned === 'walking') {
      world.add(entity, NpcApproach, { npcId, seq, retryUntilMs: null });
    } else if (planned !== 'busy') {
      failed(planned);
    } else if (clock.nowMs >= retryUntilMs) {
      failed(NPC_ERRORS.unreachable);
    }
    return;
  }
  if (!isMoving(world, entity)) failed(NPC_ERRORS.unreachable);
}

/**
 * `npc.approach` (phase `update`, order 22, after `loot.auto_pickup`): opens the dialogue on arrival
 * within `talk_range_m` (not in combat), plans again while `retryUntilMs` runs, and reports a walk
 * that ended short as `npc.approach_failed {unreachable}`.
 */
export const approachSystem: SystemDef = {
  id: 'npc.approach',
  phase: 'update',
  order: 22,
  run(ctx) {
    for (const entity of ctx.world.query(NpcApproach)) approach(ctx, entity);
  },
};

/**
 * `npc.leash` (phase `update`, order 23): closes a conversation with `left` beyond `leave_range_m`
 * (walking away, a teleport).
 */
export const leashSystem: SystemDef = {
  id: 'npc.leash',
  phase: 'update',
  order: 23,
  run(ctx) {
    const { world, content } = ctx;
    for (const entity of world.query(NpcSession)) {
      const npc = placementFor(ctx, entity, world.require(entity, NpcSession).npcId);
      if (!npc || distanceToNpc(ctx, entity, npc) > content.balance.npc.leave_range_m) {
        closeSession(ctx, entity, 'left');
      }
    }
  },
};
