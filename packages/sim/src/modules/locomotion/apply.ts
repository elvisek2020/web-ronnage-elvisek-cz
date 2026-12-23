import type { EntityId, SimContext } from '../../core';
import { endRoute, setSpeedFactor } from '../movement';
import { Run } from './components';

/**
 * @internal Writes `next` as the entity's `Run` and re-applies the speed factor (M4.5.md §6.3):
 * `active = intent && !locked && run_factor > 1`; when `active` changes, `setSpeedFactor` gets
 * `run_factor` or 1 (a running path is re-timed). Emits `locomotion.run_changed` when the
 * intent or the locked state differs from `before` (`lockStarted` only for unlocked → locked).
 *
 * An expired lockout (`lockedUntilMs <= now`) is stored as 0, so `lockedUntilMs > 0` always
 * means "last reported as locked": an unlock is reported exactly once, whether the sweep
 * (`locomotion.unlock`), a respawn or a `set_run` in the same tick notices it first.
 */
export function applyRun(ctx: SimContext, entity: EntityId, before: Run, next: Run): void {
  const { world, clock, content } = ctx;
  const runFactor = content.balance.movement.run_factor;
  const lockedUntilMs = next.lockedUntilMs > clock.nowMs ? next.lockedUntilMs : 0;
  const locked = lockedUntilMs > 0;
  const active = next.intent && !locked && runFactor > 1;
  if (active !== before.active) setSpeedFactor(ctx, entity, active ? runFactor : 1);
  if (
    next.intent !== before.intent ||
    lockedUntilMs !== before.lockedUntilMs ||
    active !== before.active
  ) {
    world.add(entity, Run, { intent: next.intent, lockedUntilMs, active });
  }
  const wasLocked = before.lockedUntilMs > 0;
  if (next.intent !== before.intent || locked !== wasLocked) {
    const lockStarted = locked && !wasLocked;
    ctx.bus.emit('locomotion.run_changed', { entity, run: next.intent, locked, lockStarted });
  }
}

/**
 * @internal A hit dealt or taken (also a miss): ends the rest of a long walk (M4.15, ADR 0048: the
 * character finishes the leg it is on) and locks running. Combat lockout (M4.5.md §6.3): raises `lockedUntilMs` to now +
 * `run_combat_lockout_s` for an entity with `Run`; nothing when the lockout is 0.
 */
export function lockRun(ctx: SimContext, entity: EntityId): void {
  endRoute(ctx, entity, 'combat');
  const lockoutMs = ctx.content.balance.movement.run_combat_lockout_s * 1000;
  if (lockoutMs <= 0 || !ctx.world.exists(entity)) return;
  const run = ctx.world.get(entity, Run);
  if (!run) return;
  const lockedUntilMs = Math.max(run.lockedUntilMs, ctx.clock.nowMs + lockoutMs);
  applyRun(ctx, entity, run, { ...run, lockedUntilMs });
}
