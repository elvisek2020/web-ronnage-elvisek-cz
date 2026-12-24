import type { SystemDef } from '../../core';
import { isFightOver } from '../vitals';
import { applyRun } from './apply';
import { Run } from './components';

/**
 * `locomotion.unlock` (pre_update, order 20 = after `ai.think`, before `movement.advance`):
 * every `Run` whose lockout expired (0 < lockedUntilMs <= now) or whose fight is over sooner (`isFightOver` of `vitals`:
 * nothing alive fights the character) gets lockedUntilMs 0, the speed
 * factor is re-applied (a running path is re-timed before it advances this tick) and
 * `locomotion.run_changed` is emitted (M4.5.md §6.3).
 */
export const unlockSystem: SystemDef = {
  id: 'locomotion.unlock',
  phase: 'pre_update',
  order: 20,
  run(ctx) {
    const now = ctx.clock.nowMs;
    for (const entity of ctx.world.query(Run)) {
      const run = ctx.world.require(entity, Run);
      if (run.lockedUntilMs === 0) continue;
      if (run.lockedUntilMs <= now || isFightOver(ctx, entity)) {
        applyRun(ctx, entity, run, { ...run, lockedUntilMs: 0 });
      }
    }
  },
};
