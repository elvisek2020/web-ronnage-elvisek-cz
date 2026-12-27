import { runFactorOf } from '@ronnage/shared';
import type { EntityId, SimContext } from '../../core';
import { endRoute, setSpeedFactor } from '../movement';
import { Run } from './components';

/**
 * @internal Writes `next` as the entity's `Run` and re-applies the speed factor (M4.5.md §6.3):
 * `active = intent && !locked && run_factor > 1`; when `active` changes, `setSpeedFactor` gets
 * `run_factor` or 1 (a running path is re-timed). P1: in water that slows it is a number between them (`runFactorOf`, the same expression the
 * client predicts with); nothing is emitted for the water. Emits `locomotion.run_changed` when the
 * intent or the locked state differs from `before` (`lockStarted` only for unlocked → locked).
 *
 * An expired lockout (`lockedUntilMs <= now`) is stored as 0, so `lockedUntilMs > 0` always
 * means "last reported as locked": an unlock is reported exactly once, whether the sweep
 * (`locomotion.unlock`), a respawn or a `set_run` in the same tick notices it first.
 */
export function applyRun(ctx: SimContext, entity: EntityId, before: Run, next: Run): void {
  const { world, clock, content } = ctx;
  const { player_speed_mps: walkMps, run_factor: runFactor } = content.balance.movement;
  const lockedUntilMs = next.lockedUntilMs > clock.nowMs ? next.lockedUntilMs : 0;
  const locked = lockedUntilMs > 0;
  const active = next.intent && !locked && runFactor > 1;
  const factorOf = (isActive: boolean, wadeStep: number | undefined): number =>
    runFactorOf(
      { intent: isActive, locked: false, wadeStep: wadeStep ?? null },
      { runFactor, walkMps },
    );
  const factor = factorOf(active, next.wadeStep);
  if (factor !== factorOf(before.active, before.wadeStep)) setSpeedFactor(ctx, entity, factor);
  if (
    next.intent !== before.intent ||
    lockedUntilMs !== before.lockedUntilMs ||
    active !== before.active ||
    next.wadeStep !== before.wadeStep
  ) {
    const { wadeStep } = next;
    const water = wadeStep === undefined ? {} : { wadeStep };
    world.add(entity, Run, { intent: next.intent, lockedUntilMs, active, ...water });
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

/**
 * P1 (ADR 0095): the water `entity` stands in lets it make steps of at most `mps` (`wadeStepOf`), null = it does not slow. A running path is re-timed,
 * whoever walks or fights notices nothing. Idempotent; no-op without `Run` (creatures).
 */
export function setWadeStep(ctx: SimContext, entity: EntityId, mps: number | null): void {
  const run = ctx.world.exists(entity) ? ctx.world.get(entity, Run) : undefined;
  if (!run || (run.wadeStep ?? null) === mps) return;
  const { intent, lockedUntilMs, active } = run;
  const water = mps === null ? {} : { wadeStep: mps };
  applyRun(ctx, entity, run, { intent, lockedUntilMs, active, ...water });
}
