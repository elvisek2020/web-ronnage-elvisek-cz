import type { SystemDef } from '../../core';
import { advanceChains } from './chains';
import { processDeliveries } from './rewards';
import { advanceRun, refreshLastHp } from './run';
import { eventsStateOf, runsOf } from './state';

/**
 * `events.run` (pre_update, order 15 = after `ai.think`, before `locomotion.unlock`): phase
 * transitions, wave spawns (incl. mobs queued by `max_alive`), success / time-out checks, reward
 * delivery retries, held reward expiry and XP waiting for an absent character (docs/milestones/M5.1.md §6.1.2);
 * R2.3: the steps of chains, their aftermaths and who is there to start one (chains.ts).
 */
export const runSystem: SystemDef = {
  id: 'events.run',
  phase: 'pre_update',
  order: 15,
  run(ctx) {
    const state = eventsStateOf(ctx.world);
    if (state.runs.invasion) advanceRun(ctx, state.runs.invasion);
    advanceChains(ctx);
    for (const run of runsOf(ctx.world)) {
      if (run.phase === 'running') refreshLastHp(ctx, run);
    }
    if (state.deliveries.length > 0 || state.held.size > 0 || state.awaitingXp.size > 0) {
      processDeliveries(ctx);
    }
  },
};
