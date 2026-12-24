import type { EventBus, SimContext } from '../../core';
import { applyRun, lockRun } from './apply';
import { Run } from './components';

/**
 * M4.5.md §6.3: `presence.player_entered` adds `Run` (intent off, unlocked); every
 * `combat.attack_resolved` locks `src` and `dst`, every `vitals.damaged` locks `entity` and
 * `source`, M7: every `skills.hit` locks `src` and `dst` (lockout = now + `run_combat_lockout_s`; on lock start the factor drops to 1 and
 * `locomotion.run_changed` is emitted); `vitals.respawned` clears the lockout.
 */
export function subscribeLocomotion(bus: EventBus, ctx: SimContext): void {
  const { world } = ctx;
  bus.on('presence.player_entered', ({ entity }) => {
    if (world.exists(entity))
      world.add(entity, Run, { intent: false, lockedUntilMs: 0, active: false });
  });
  bus.on('combat.attack_resolved', ({ src, dst }) => {
    lockRun(ctx, src);
    lockRun(ctx, dst);
  });
  // M7 (M7.md §6.3): a skill hit (also a miss) locks like a swing.
  bus.on('skills.hit', ({ src, dst }) => {
    lockRun(ctx, src);
    lockRun(ctx, dst);
  });
  bus.on('vitals.damaged', ({ entity, source, hazard }) => {
    // M4.18: who burns must be able to run out of it.
    if (hazard !== undefined) return;
    lockRun(ctx, entity);
    if (source !== null) lockRun(ctx, source);
  });
  bus.on('vitals.respawned', ({ entity }) => {
    if (!world.exists(entity)) return;
    const run = world.get(entity, Run);
    if (run) applyRun(ctx, entity, run, { ...run, lockedUntilMs: 0 });
  });
}
