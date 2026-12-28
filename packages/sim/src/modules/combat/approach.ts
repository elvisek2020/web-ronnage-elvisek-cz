/**
 * Walking into the reach of a target: shared by the auto-attack (`combat.update`) and, since M4.16
 * (ADR 0031 addendum), by a player's skill out of range (`skills.approach`).
 */
import type { EntityId, SimContext, World } from '../../core';
import {
  avoidsGroundAt,
  MOVEMENT_ERRORS,
  MovePath,
  planMove,
  steerVelocityOf,
  stopMoving,
} from '../movement';
import { Position } from '../spatial';
import { distanceXZ } from './api';

/** `planMove` failure that means "try again later" (path-search budgets, ADR 0008). */
const BUSY = 'busy';
/**
 * M4.6: `planMove` failures of a lead goal in front of a steering target (into a wall, off the
 * zone, behind water) after which the chase retries once with the standing-target goal.
 */
const LEAD_RETRY_REASONS: ReadonlySet<string> = new Set([
  MOVEMENT_ERRORS.blocked,
  MOVEMENT_ERRORS.out_of_bounds,
  MOVEMENT_ERRORS.unreachable,
]);

/** `planMove` failures that keep the chase and try the approach again later. */
const KEEP_REASONS: ReadonlySet<string> = new Set([BUSY, MOVEMENT_ERRORS.immobile]);

/** M4.13: `planMove` failures that prove there is no (short enough) way to the target. */
const UNREACHABLE_REASONS: ReadonlySet<string> = new Set([
  MOVEMENT_ERRORS.unreachable,
  MOVEMENT_ERRORS.detour,
  MOVEMENT_ERRORS.blocked,
]);

/** What a chase remembers between two plans (fields of `AutoAttack` and `SkillApproach`). */
export interface ApproachPlan {
  /** Earliest `clock.nowMs` of the next plan. */
  repathAtMs: number;
  /** Goal of the running path; null = none planned (yet, or the last try has to be repeated). */
  goal: { x: number; z: number } | null;
}

export interface ApproachOptions {
  /** `MovePath.by` of the paths. */
  by: string;
  seq: number;
  /** How far from a standing target the walk ends (m). */
  standOffM: number;
}

/**
 * - `keep`: the running path is still good (or it is too early to try again);
 * - `planned`: remember this plan (`goal` null = no path now, the search has no credit or the walker
 *   is rooted: try again at `repathAtMs`);
 * - `lost`: no way; `unreachable` = proven, not just too far or out of the zone.
 */
export type ApproachStep =
  { kind: 'keep' } | ({ kind: 'planned' } & ApproachPlan) | { kind: 'lost'; unreachable: boolean };

/**
 * The point `lead` metres along the polyline from `from` through `waypoints` (the last waypoint
 * when the polyline is shorter): where a walking target will be after `lead` metres.
 */
function leadPoint(
  from: { x: number; z: number },
  waypoints: readonly { x: number; z: number }[],
  lead: number,
): { x: number; z: number } {
  let x = from.x;
  let z = from.z;
  let left = lead;
  for (const w of waypoints) {
    const dx = w.x - x;
    const dz = w.z - z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d >= left) {
      return d > 0 ? { x: x + (dx / d) * left, z: z + (dz / d) * left } : { x, z };
    }
    x = w.x;
    z = w.z;
    left -= d;
  }
  return { x, z };
}

/** M4.18: how much closer to the target a walk may end to get off ground that hurts, and the step it is looked for (m). */
const CLOSER_M = 1.5;
const CLOSER_STEP_M = 0.25;

/**
 * The point `standOffM` in front of a standing target; on ground that hurts the first harmless one up to `CLOSER_M` nearer
 * to the target, if there is one.
 */
function standOffPoint(
  ctx: SimContext,
  walker: EntityId,
  from: { x: number; z: number },
  target: { x: number; z: number },
  standOffM: number,
): { x: number; z: number } {
  const d = distanceXZ(from, target);
  if (!(d > 0)) return { x: target.x, z: target.z };
  const at = (offM: number) => ({
    x: target.x + ((from.x - target.x) / d) * offM,
    z: target.z + ((from.z - target.z) / d) * offM,
  });
  const usual = at(standOffM);
  if (!avoidsGroundAt(ctx, walker, usual.x, usual.z)) return usual;
  for (
    let closer = CLOSER_STEP_M;
    closer <= Math.min(CLOSER_M, standOffM);
    closer += CLOSER_STEP_M
  ) {
    const point = at(standOffM - closer);
    if (!avoidsGroundAt(ctx, walker, point.x, point.z)) return point;
  }
  return usual;
}

/** Does something keep `walker` where it stands, so that no attack may lead it away? Asked in every tick of a chase. */
export type ApproachHold = (ctx: SimContext, walker: EntityId) => boolean;

const approachHolds = new WeakMap<World, ApproachHold[]>();
const attackHolds = new WeakMap<World, ApproachHold[]>();

function add(holds: WeakMap<World, ApproachHold[]>, world: World, hold: ApproachHold): void {
  const list = holds.get(world);
  if (list) list.push(hold);
  else holds.set(world, [hold]);
}

/**
 * V1: who says that an attack waits instead of walking: `skills`, for whoever stands on a crust while the ground glows (step-aside.ts); `combat`
 * stands below the modules that know it. Several may, one is enough.
 */
export const registerApproachHold = (world: World, hold: ApproachHold): void =>
  add(approachHolds, world, hold);

/**
 * PV1: who says that an attack does nothing at all now, neither a step nor a blow: `encounters`, while a creature listens. The attack stays, and so does
 * a walk into the range of a skill; both go on by themselves once nobody holds them. Several may, one is enough.
 */
export const registerAttackHold = (world: World, hold: ApproachHold): void =>
  add(attackHolds, world, hold);

/** PV1: does the attack of `walker` rest now (`registerAttackHold`)? */
export const isAttackHeld = (ctx: SimContext, walker: EntityId): boolean =>
  attackHolds.get(ctx.world)?.some((hold) => hold(ctx, walker)) === true;

/**
 * One tick of the walk of `walker` to `target`, called only while the target is out of reach (both
 * have a Position). No own path running (first plan, arrived, halted) -> plan now, unless the last
 * try has to wait (goal null + repathAtMs ahead). A running one is re-planned at most every
 * `repath_interval_ms` and only when the target moved more than `repath_min_shift_m` from its goal.
 */
export function planApproach(
  ctx: SimContext,
  walker: EntityId,
  target: EntityId,
  plan: ApproachPlan,
  options: ApproachOptions,
): ApproachStep {
  const { world, clock, content } = ctx;
  const rules = content.balance.combat;
  const now = clock.nowMs;
  const position = world.require(walker, Position);
  const targetPosition = world.require(target, Position);
  if (approachHolds.get(world)?.some((hold) => hold(ctx, walker))) {
    if (world.get(walker, MovePath)?.by === options.by) stopMoving(ctx, walker, 'halted');
    return { kind: 'keep' };
  }
  if (world.get(walker, MovePath)?.by === options.by) {
    if (now < plan.repathAtMs) return { kind: 'keep' };
    if (plan.goal !== null && distanceXZ(plan.goal, targetPosition) <= rules.repath_min_shift_m) {
      return { kind: 'keep' };
    }
  } else if (plan.goal === null && now < plan.repathAtMs) {
    return { kind: 'keep' };
  }
  // M4.5 (ADR 0016): a walking target is chased at the point of its own path where it will be
  // one repath interval from now (no stand-off offset). Aiming at its stale position, short of it,
  // made the attacker arrive behind a target that walks straight away, waste the arrival tick and
  // stay out of reach whatever its speed; the caller's reach check halts the chase in time anyway.
  const targetPath = world.get(target, MovePath);
  // M4.6 (ADR 0022): a steering target has no path; it is led by its steering velocity over the
  // same repath interval. A lead goal that cannot be planned (wall, zone edge, other region) falls
  // back to the standing-target goal once.
  const steer = targetPath ? null : steerVelocityOf(world, target);
  const standingGoal = standOffPoint(ctx, walker, position, targetPosition, options.standOffM);
  let goal: { x: number; z: number };
  if (targetPath) {
    goal = leadPoint(
      targetPosition,
      targetPath.waypoints,
      (targetPath.speed * rules.repath_interval_ms) / 1000,
    );
  } else if (steer) {
    const leadS = rules.repath_interval_ms / 1000;
    goal = { x: targetPosition.x + steer.vx * leadS, z: targetPosition.z + steer.vz * leadS };
  } else {
    goal = standingGoal;
  }
  const chase = { seq: options.seq, by: options.by, maxPathLengthM: rules.max_chase_path_m };
  let result = planMove(ctx, walker, goal, chase);
  if (steer && !result.ok && LEAD_RETRY_REASONS.has(result.reason)) {
    goal = standingGoal;
    result = planMove(ctx, walker, goal, chase);
  }
  // M4.13 (M4.13.md §2.5): the stand-off point (or the lead point of a walking target, e.g. a scared
  // mob) may lie in a wall or behind a detour although the target itself can be reached: the approach
  // retries once with the target's own position before it is given up.
  if (!result.ok && !KEEP_REASONS.has(result.reason)) {
    const searched = result.reason === MOVEMENT_ERRORS.detour;
    goal = { x: targetPosition.x, z: targetPosition.z };
    result = planMove(ctx, walker, goal, chase);
    // The first search already spent the credit: `busy` would repeat both searches for ever.
    if (searched && !result.ok && result.reason === BUSY) {
      result = { ok: false, reason: MOVEMENT_ERRORS.detour };
    }
  }
  const repathAtMs = now + rules.repath_interval_ms;
  if (result.ok) return { kind: 'planned', repathAtMs, goal };
  // M7: a rooted walker (`Immobile` by `effects`) keeps its intent and retries like `busy`.
  if (KEEP_REASONS.has(result.reason)) return { kind: 'planned', repathAtMs, goal: null };
  return { kind: 'lost', unreachable: UNREACHABLE_REASONS.has(result.reason) };
}
