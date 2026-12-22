import type { Zone } from '@ronnage/content-schema';
import { z } from 'zod';
import {
  profiled,
  type CommandResult,
  type EntityId,
  type SimContext,
  type World,
} from '../../core';
import {
  cellAt,
  InZone,
  isInsideZone,
  navGridFor,
  navRegions,
  nearestWalkable,
  Position,
  type GridCell,
  type NavGrid,
} from '../spatial';
import {
  Immobile,
  MoveHold,
  MovePath,
  MoveSpeed,
  SearchCredit,
  SpeedFactor,
  SpeedSources,
  Steer,
} from './components';
import { PATH_SEARCH_SECTION } from './constants';
import {
  findPath,
  pathCostBound,
  pathLength,
  searchWindow,
  smoothPath,
  truncatePath,
} from './pathfinding';
import {
  MOVEMENT_ERRORS,
  type PlanMoveOptions,
  type SteerEndReason,
  type StopReason,
  type TeleportReason,
} from './types';

/** `seq` is chosen by the client and echoed back: an unsigned 32-bit integer. */
const Seq = z.number().int().min(0).max(0xffff_ffff);
const FiniteNumber = z.number().refine(Number.isFinite);
const PositiveFinite = FiniteNumber.refine((n) => n > 0);

const TargetSchema = z.object({ x: FiniteNumber, z: FiniteNumber });
const PlanMoveOptionsSchema = z.object({
  seq: Seq.optional(),
  speed: PositiveFinite.optional(),
  by: z.string().optional(),
  maxPathLengthM: PositiveFinite.optional(),
  allowPartial: z.boolean().optional(),
});

/** A goal closer than this to the current position is a trivial move (no search, no path). */
const ARRIVED_EPSILON_M = 0.01;

const reject = (reason: string): CommandResult => ({ ok: false, reason });

/** @internal Shared by the movement commands and `planMove`. */
export interface Mover {
  entity: EntityId;
  position: Position;
  zone: Zone;
  grid: NavGrid;
  start: GridCell;
}

/**
 * @internal Step 1 of every movement action: the entity must exist, have Position + InZone, live
 * in a known zone and stand inside its grid. Anything else is `invalid_actor`.
 */
export function resolveMover(actor: EntityId | null, ctx: SimContext): Mover | null {
  const { world, content } = ctx;
  if (actor === null || !world.exists(actor)) return null;
  const position = world.get(actor, Position);
  const inZone = world.get(actor, InZone);
  if (!position || !inZone) return null;
  const zone = Object.hasOwn(content.zones, inZone.zoneId)
    ? content.zones[inZone.zoneId]
    : undefined;
  if (!zone) return null;
  const grid = navGridFor(content, inZone.zoneId);
  const start = cellAt(grid, position.x, position.z);
  if (!start) return null;
  return { entity: actor, position, zone, grid, start };
}

function distance(ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  return Math.sqrt(dx * dx + dz * dz);
}

/**
 * Search work done in the current tick, per world (the module is shared by every simulation).
 * Reset lazily when the tick changes. Zone-wide backstop only: fairness between entities comes
 * from each entity's own SearchCredit.
 */
const budgetByWorld = new WeakMap<World, { tick: number; used: number }>();

function budgetFor(ctx: SimContext): { tick: number; used: number } {
  let budget = budgetByWorld.get(ctx.world);
  if (!budget || budget.tick !== ctx.clock.tick) {
    budget = { tick: ctx.clock.tick, used: 0 };
    budgetByWorld.set(ctx.world, budget);
  }
  return budget;
}

/** M6.2: most window samples kept per world between two drains (older ones are dropped). */
const MAX_WINDOW_SAMPLES = 1024;
const windowSamplesByWorld = new WeakMap<World, number[]>();

/**
 * M6.2 (§6.6, metric `ronnage_path_window_cells`): the cell counts of the A* search windows of
 * `planMove` since the last call (oldest first, at most 1024), then forgets them. Pure bookkeeping
 * on the side: never read by the simulation, so results stay deterministic.
 */
export function drainPathWindowSamples(world: World): number[] {
  const samples = windowSamplesByWorld.get(world);
  if (!samples || samples.length === 0) return [];
  windowSamplesByWorld.set(world, []);
  return samples;
}

function recordWindow(world: World, cells: number): void {
  let samples = windowSamplesByWorld.get(world);
  if (!samples) {
    samples = [];
    windowSamplesByWorld.set(world, samples);
  }
  if (samples.length >= MAX_WINDOW_SAMPLES) samples.shift();
  samples.push(cells);
}

/** The entity's search credit now: stored nodes + refill since the last update, capped. */
function creditNow(ctx: SimContext, entity: EntityId, capacity: number, perSecond: number): number {
  const credit = ctx.world.get(entity, SearchCredit);
  if (!credit) return capacity;
  const refill = (Math.max(0, ctx.clock.nowMs - credit.atMs) * perSecond) / 1000;
  return Math.min(capacity, credit.nodes + refill);
}

/** @internal Removes MovePath and emits `movement.stopped` with the current position. */
export function stopWalking(ctx: SimContext, mover: Mover, reason: StopReason): void {
  ctx.world.remove(mover.entity, MovePath);
  const { x, z, heading } = mover.position;
  ctx.bus.emit('movement.stopped', { entity: mover.entity, reason, x, z, heading });
}

/** Walking speed without a `SpeedFactor`: `MoveSpeed`, else `balance.movement.player_speed_mps`. */
function baseSpeed(ctx: SimContext, entity: EntityId): number {
  return ctx.world.get(entity, MoveSpeed)?.mps ?? ctx.content.balance.movement.player_speed_mps;
}

/**
 * @internal M4.5: the speed of a path planned without an explicit speed (base x `SpeedFactor`);
 * M4.6: also the speed of every steering step.
 */
export function factoredSpeed(ctx: SimContext, entity: EntityId): number {
  return baseSpeed(ctx, entity) * (ctx.world.get(entity, SpeedFactor)?.factor ?? 1);
}

/**
 * @internal M4.6 (docs/milestones/M4.6.md §4.3): ends the entity's ACTIVE steering intent with
 * `reason`: `Steer` keeps its `seq` with `active: false`, `ended` and the current tick, and
 * `movement.steer_ended` carries the current position. Never touches `MovePath`. Returns false
 * (no event) when the entity was not steering.
 */
export function endSteering(ctx: SimContext, entity: EntityId, reason: SteerEndReason): boolean {
  const { world, clock } = ctx;
  if (!world.exists(entity)) return false;
  const steer = world.get(entity, Steer);
  if (!steer || !steer.active) return false;
  world.add(entity, Steer, { ...steer, active: false, ended: reason, tick: clock.tick });
  const position = world.get(entity, Position);
  ctx.bus.emit('movement.steer_ended', {
    entity,
    seq: steer.seq,
    reason,
    x: position?.x ?? 0,
    z: position?.z ?? 0,
    tick: clock.tick,
  });
  return true;
}

/**
 * M4.6 review fix: public form of `endSteering` for other modules (combat ends the steering when
 * an auto-attack starts, so an own attack and keyboard steering never run together). Returns
 * false (no event) when the entity was not steering.
 */
export function stopSteering(
  ctx: SimContext,
  entity: EntityId,
  reason: SteerEndReason = 'superseded',
): boolean {
  return endSteering(ctx, entity, reason);
}

/**
 * M4.6 review fix (`movement.steer_reset`): ends active steering (`superseded`, with
 * `movement.steer_ended`) and removes `Steer`, so the next `movement.steer` with ANY `seq` starts a
 * new intent. The room calls it (through the command) when a new connection takes the character
 * over: that page's `seq` counter restarts at 0.
 */
export function resetSteering(ctx: SimContext, entity: EntityId): void {
  if (!ctx.world.exists(entity)) return;
  endSteering(ctx, entity, 'superseded');
  ctx.world.remove(entity, Steer);
}

/**
 * Plans a path for `entity` to `target` and starts walking (M3, docs/milestones/M3.md §5.1).
 * Same checks, budgets and events as `movement.move_to` (M2.md §5.3 steps 1-11; step 1 uses
 * `entity`, step 2 validates `target`/`options`) plus `immobile` after step 2. `move_to` itself
 * is `planMove(ctx, actor, payload, { seq, allowPartial: true })`. Returns the command-style
 * result; a rejection never touches the running MovePath.
 *
 * M4.2 (ADR 0012, M4.2.md §6.1): two length limits. `walkLimit` (`max_path_length_m`, tightened
 * by `maxPathLengthM`) is the longest walk; `searchLimit` bounds the A* search and is
 * max(walkLimit, `max_detour_path_length_m`) with `allowPartial`, else walkLimit. A shortest path
 * between the two limits is cut to its first walkLimit metres (`movement.started.partial`); a
 * longer one is `detour`. `too_far` is only the straight-line check (step 4).
 *
 * M4.6 (ADR 0022, M4.6.md §4.4): an accepted plan (a new path, or the trivial "already there"
 * move) ends the entity's active steering with `superseded`, right after the path is stored.
 *
 * M4.9 (ADR 0025 addendum, M4.9.md §4.1): step 2c, right after `immobile`: an entity with
 * `MoveHold` (seated) is refused with `held` before anything happens (no A*, no search credit, no
 * `movement.started`, steering untouched). This covers the own `move_to`, the combat chase and the
 * loot approach, so a refused intent never stands a seated character up.
 */
export function planMove(
  ctx: SimContext,
  entity: EntityId,
  target: { x: number; z: number },
  options: PlanMoveOptions = {},
): CommandResult {
  // 1. entity
  const mover = resolveMover(entity, ctx);
  if (!mover) return reject(MOVEMENT_ERRORS.invalid_actor);
  // 2. target + options
  const parsedTarget = TargetSchema.safeParse(target);
  const parsedOptions = PlanMoveOptionsSchema.safeParse(options);
  if (!parsedTarget.success || !parsedOptions.success) {
    return reject(MOVEMENT_ERRORS.invalid_payload);
  }
  const { x, z } = parsedTarget.data;
  const { seq = 0, by, speed: speedOption, maxPathLengthM, allowPartial } = parsedOptions.data;
  // 2b. immobile (dead)
  if (ctx.world.has(mover.entity, Immobile)) return reject(MOVEMENT_ERRORS.immobile);
  // 2c. M4.9: held in place (seated). No search, no credit, no events, the state stays untouched.
  if (ctx.world.has(mover.entity, MoveHold)) return reject(MOVEMENT_ERRORS.held);
  const rules = ctx.content.balance.movement;
  const walkLimit =
    maxPathLengthM === undefined
      ? rules.max_path_length_m
      : Math.min(rules.max_path_length_m, maxPathLengthM);
  const searchLimit =
    allowPartial === true ? Math.max(walkLimit, rules.max_detour_path_length_m) : walkLimit;
  const { position, grid, start } = mover;
  // 3. zone rectangle
  if (!isInsideZone(mover.zone, x, z)) return reject(MOVEMENT_ERRORS.out_of_bounds);
  // 4. straight-line distance
  if (distance(position.x, position.z, x, z) > rules.max_target_distance_m) {
    return reject(MOVEMENT_ERRORS.too_far);
  }
  // 5. walkable goal (snapped)
  const goal = nearestWalkable(grid, x, z, rules.snap_radius_m);
  if (!goal) return reject(MOVEMENT_ERRORS.blocked);
  // 6. trivial move: already there
  if (distance(position.x, position.z, goal.x, goal.z) < ARRIVED_EPSILON_M) {
    if (ctx.world.has(mover.entity, MovePath)) stopWalking(ctx, mover, 'arrived');
    // M4.6: an accepted move intent replaces keyboard steering even when there is nothing to walk.
    endSteering(ctx, mover.entity, 'superseded');
    return { ok: true };
  }
  const goalCell = cellAt(grid, goal.x, goal.z);
  if (!goalCell) return reject(MOVEMENT_ERRORS.blocked); // unreachable: goal is clamped inside
  let cells: GridCell[];
  let expanded = 0;
  if (goalCell.col === start.col && goalCell.row === start.row) {
    // 7. same cell: a straight step, no search
    cells = [start];
  } else {
    // 8. connectivity: a goal in another walkable region is refused in O(1), without a search.
    //    (A start on a blocked cell has no region; A* decides then.)
    const regions = navRegions(grid);
    const startRegion = regions[start.row * grid.cols + start.col] as number;
    const goalRegion = regions[goalCell.row * grid.cols + goalCell.col] as number;
    if (startRegion !== 0 && startRegion !== goalRegion) {
      return reject(MOVEMENT_ERRORS.unreachable);
    }
    // 9. budgets: the entity's own credit, the zone backstop, the hard cap
    const cap = rules.max_search_nodes;
    const credit = creditNow(ctx, mover.entity, cap, rules.search_credit_per_s);
    const budget = budgetFor(ctx);
    const zoneLimit =
      budget.used >= rules.search_budget_per_tick
        ? rules.search_nodes_when_busy
        : Number.POSITIVE_INFINITY;
    const limit = Math.floor(Math.min(cap, credit, zoneLimit));
    if (limit < 1) return reject(MOVEMENT_ERRORS.busy);
    // 10. A*, bounded by the search length limit (M6.2: windowed around the start)
    const maxCost = pathCostBound(searchLimit, grid.cellSize);
    const result = profiled(ctx, PATH_SEARCH_SECTION, () =>
      findPath(grid, start, goalCell, { maxNodes: limit, maxCost }),
    );
    const win = searchWindow(grid, start, maxCost);
    recordWindow(ctx.world, (win.c1 - win.c0 + 1) * (win.r1 - win.r0 + 1));
    expanded = result.expanded;
    budget.used += expanded;
    ctx.world.add(mover.entity, SearchCredit, {
      nodes: Math.max(0, credit - expanded),
      atMs: ctx.clock.nowMs,
    });
    if (!result.ok) {
      if (result.reason === 'unreachable') return reject(MOVEMENT_ERRORS.unreachable);
      // The hard cap covers the whole length-bounded search area (content:check), so reaching
      // it means "longer than allowed" too; a smaller credit/zone limit means "try later".
      if (result.reason === 'too_far' || limit >= cap) return reject(MOVEMENT_ERRORS.detour);
      return reject(MOVEMENT_ERRORS.busy);
    }
    cells = result.cells;
  }
  // 11. smoothing + path limits, then walk (replaces a running path without a `stopped`)
  let points = smoothPath(grid, position, cells, goal);
  const length = pathLength(points);
  // Smoothing never lengthens a path, but the grid cost bound has GRID_PATH_SLACK.
  if (length > searchLimit) return reject(MOVEMENT_ERRORS.detour);
  let partial = false;
  if (length > walkLimit) {
    if (allowPartial !== true) return reject(MOVEMENT_ERRORS.detour);
    points = truncatePath(points, walkLimit);
    partial = true;
  }
  if (points.length > rules.max_waypoints) return reject(MOVEMENT_ERRORS.detour);
  // M4.5 (ADR 0016): an explicit speed is fixed; otherwise base speed x SpeedFactor.
  const speed = speedOption ?? factoredSpeed(ctx, mover.entity);
  const path: MovePath = {
    waypoints: points.slice(1).map((p) => ({ x: p.x, z: p.z })),
    speed,
    seq,
  };
  if (by !== undefined) path.by = by;
  if (speedOption !== undefined) path.fixedSpeed = true;
  ctx.world.add(mover.entity, MovePath, path);
  // M4.6 (ADR 0022): every new path (own move_to, combat approach, AI) ends keyboard steering.
  endSteering(ctx, mover.entity, 'superseded');
  ctx.bus.emit('movement.started', {
    entity: mover.entity,
    seq,
    points: points.map((p) => ({ x: p.x, z: p.z })),
    speed,
    tick: ctx.clock.tick,
    searchNodes: expanded,
    ...(partial ? { partial: true } : {}),
  });
  return { ok: true };
}

/**
 * Stops a walking entity (M3): removes MovePath and emits `movement.stopped { reason }` (default
 * `halted`). Returns false (no event) when it was not walking.
 */
export function stopMoving(
  ctx: SimContext,
  entity: EntityId,
  reason: StopReason = 'halted',
): boolean {
  const { world } = ctx;
  if (!world.exists(entity) || !world.has(entity, MovePath)) return false;
  const position = world.get(entity, Position);
  world.remove(entity, MovePath);
  const { x, z, heading } = position ?? { x: 0, z: 0, heading: 0 };
  ctx.bus.emit('movement.stopped', { entity, reason, x, z, heading });
  return true;
}

/**
 * Sets or clears `Immobile` (M3). Setting does NOT stop a running path by itself: callers stop it
 * with `stopMoving` first (vitals does both on death).
 */
export function setImmobile(world: World, entity: EntityId, immobile: boolean, by: string): void {
  if (!world.exists(entity)) return;
  if (immobile) world.add(entity, Immobile, { by });
  else world.remove(entity, Immobile);
}

/**
 * M4.9 (docs/milestones/M4.9.md §4.1): adds (`held` true) or removes `by` from the entity's
 * `MoveHold` set; the component exists exactly while the set is non-empty. Idempotent, no events,
 * does NOT stop a running path or steering by itself (callers stop them first, like `rest.sit`).
 * No-op for unknown entities. FINAL (designer).
 */
export function setMoveHold(world: World, entity: EntityId, by: string, held: boolean): void {
  if (!world.exists(entity)) return;
  const current = world.get(entity, MoveHold)?.by ?? [];
  const next = held
    ? [...new Set([...current, by])].sort()
    : current.filter((holder) => holder !== by);
  if (next.length === 0) world.remove(entity, MoveHold);
  else world.add(entity, MoveHold, { by: next });
}

/** Speeds closer than this count as equal (no re-timing). */
const SPEED_EPSILON = 1e-9;

/** M4.5: allowed range of a `SpeedFactor` (a factor outside is refused by `setSpeedFactor`). */
export const SPEED_FACTOR_RANGE = { min: 0.1, max: 4 } as const;

/**
 * M4.5 (ADR 0016, docs/milestones/M4.5.md §6.2): sets the entity's walking speed multiplier
 * (`factor` 1 removes the component). When the entity walks a path that was planned without an
 * explicit speed (`MovePath.fixedSpeed` not set) and the resulting speed differs, the path is
 * re-timed in place: `MovePath.speed` = base x factor (base = `MoveSpeed`, else
 * `player_speed_mps`), waypoints and `seq`/`by` unchanged, and `movement.retimed` is emitted.
 * Returns true when a path was re-timed. No-op (false) for unknown entities and for a factor
 * that is not finite or outside `SPEED_FACTOR_RANGE`.
 *
 * Never runs A*, never touches `SearchCredit` and never emits `movement.started` / `stopped`.
 */
export function setSpeedFactor(
  ctx: SimContext,
  entity: EntityId,
  factor: number,
  source = 'locomotion',
): boolean {
  const { world } = ctx;
  if (!world.exists(entity)) return false;
  if (
    !Number.isFinite(factor) ||
    factor < SPEED_FACTOR_RANGE.min ||
    factor > SPEED_FACTOR_RANGE.max
  ) {
    return false;
  }
  // M7 (ADR 0031 §5): one factor per source; SpeedFactor holds their product in source-id order
  // starting from 1 (client prediction: playerSpeedMps * (effects * run)), clamped to the range.
  const bySource = { ...(world.get(entity, SpeedSources)?.bySource ?? {}) };
  if (factor === 1) delete bySource[source];
  else bySource[source] = factor;
  const ids = Object.keys(bySource).sort();
  if (ids.length === 0) world.remove(entity, SpeedSources);
  else world.add(entity, SpeedSources, { bySource });
  const product = ids.reduce((acc, id) => acc * (bySource[id] ?? 1), 1);
  const composed = Math.min(SPEED_FACTOR_RANGE.max, Math.max(SPEED_FACTOR_RANGE.min, product));
  if (composed === 1) world.remove(entity, SpeedFactor);
  else world.add(entity, SpeedFactor, { factor: composed });
  const path = world.get(entity, MovePath);
  if (!path || path.fixedSpeed === true) return false;
  const speed = baseSpeed(ctx, entity) * composed;
  if (Math.abs(speed - path.speed) <= SPEED_EPSILON) return false;
  world.add(entity, MovePath, { ...path, speed });
  const position = world.get(entity, Position);
  const points = [
    ...(position ? [{ x: position.x, z: position.z }] : []),
    ...path.waypoints.map((p) => ({ x: p.x, z: p.z })),
  ];
  ctx.bus.emit('movement.retimed', { entity, seq: path.seq, points, speed, tick: ctx.clock.tick });
  return true;
}

/**
 * M6.2 (ADR 0040, docs/milestones/M6.2.md §6.4): additive public API for other modules (`travel`):
 * moves a living or dead entity with Position + InZone to (x, z) snapped to the nearest walkable
 * cell within `balance.movement.snap_radius_m` (`nearestWalkable`). Stops its path
 * (`stopMoving`, reason `halted`) and active steering (`stopSteering(..., 'superseded')`, the
 * stored `seq` is kept so old heartbeats never revive it), sets Position with the heading kept and
 * emits `movement.teleported`. Returns the landing point, or null (nothing changed) when the
 * entity or its zone is unknown, the point lies outside the zone or no walkable cell is near.
 * The `gm` module keeps its own `gm.teleport` (unchanged, M4.10 merges against it).
 */
export function teleport(
  ctx: SimContext,
  entity: EntityId,
  x: number,
  z: number,
  reason: TeleportReason,
): { x: number; z: number } | null {
  const { world, content } = ctx;
  if (!world.exists(entity)) return null;
  const position = world.get(entity, Position);
  const inZone = world.get(entity, InZone);
  if (!position || !inZone) return null;
  const zone = Object.hasOwn(content.zones, inZone.zoneId)
    ? content.zones[inZone.zoneId]
    : undefined;
  if (!zone || !isInsideZone(zone, x, z)) return null;
  const spot = nearestWalkable(
    navGridFor(content, inZone.zoneId),
    x,
    z,
    content.balance.movement.snap_radius_m,
  );
  if (!spot) return null;
  stopMoving(ctx, entity);
  stopSteering(ctx, entity, 'superseded');
  const { heading } = position;
  world.add(entity, Position, { x: spot.x, z: spot.z, heading });
  ctx.bus.emit('movement.teleported', { entity, x: spot.x, z: spot.z, heading, reason });
  return { x: spot.x, z: spot.z };
}
