import type { SystemDef } from '../../core';
import { processDeliveries } from './rewards';
import { advanceRun, refreshLastHp } from './run';
import { eventsStateOf } from './state';

/**
 * `events.run` (pre_update, order 15 = after `ai.think`, before `locomotion.unlock`): phase
 * transitions, wave spawns (incl. mobs queued by `max_alive`), success / time-out checks, reward
 * delivery retries, held reward expiry and XP waiting for an absent character (docs/milestones/M5.1.md §6.1.2).
 */
export const runSystem: SystemDef = {
  id: 'events.run',
  phase: 'pre_update',
  order: 15,
  run(ctx) {
    const state = eventsStateOf(ctx.world);
    const { run } = state;
    if (run !== null) {
      advanceRun(ctx, run);
      if (state.run === run && run.phase === 'running') refreshLastHp(ctx, run);
    }
    if (state.deliveries.length > 0 || state.held.size > 0 || state.awaitingXp.size > 0) {
      processDeliveries(ctx);
    }
  },
};
