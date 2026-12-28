import type { EventBus, SimContext } from '../../core';
import { cancelMark } from './api';
import { GroundMark } from './components';

/**
 * A caster that is taken away without dying (a raider after the raid, a player who leaves) takes its mark along. Death ends
 * traps here, marks that strike again and those nobody casts (HN), the mark of a cast ends with its cast (`skills`).
 */
export function subscribeMarks(bus: EventBus, ctx: SimContext): void {
  bus.on('vitals.died', ({ entity }) => {
    for (const mark of ctx.world.query(GroundMark)) {
      const laid = ctx.world.get(mark, GroundMark);
      if (laid?.source !== entity) continue;
      if (laid.armsMs !== undefined || laid.pulses || laid.loose) cancelMark(ctx, mark);
    }
  });
  bus.on('entity.destroyed', ({ entity }) => {
    for (const mark of ctx.world.query(GroundMark)) {
      if (ctx.world.get(mark, GroundMark)?.source === entity) cancelMark(ctx, mark);
    }
  });
}
