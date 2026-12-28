import type { ContentBundle, Zone } from '@ronnage/content-schema';
import { SPEED_FACTOR_LIMITS } from '@ronnage/shared';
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
  hazardGridFor,
  InZone,
  isInsideZone,
  navGridFor,
  navRegions,
  nearestWalkable,
  Position,
  routeGraph,
  type GridCell,
  type NavGrid,
  type Point2,
  type RouteGraph,
} from '../spatial';
import {
  Immobile,
  MoveHold,
  MovePath,
  MoveSpeed,
  Planted,
  SearchCredit,
  SpeedFactor,
  SpeedSources,
  Steer,
  type PathRoute,
} from './components';
import { PATH_SEARCH_SECTION, ROUTE_SEARCH_SECTION } from './constants';
import { findPathOnce } from './failed-searches';
import { avoidedGroundIn } from './ground';
import { groundPriceIn } from './ground-price';
import {
  findPath,
  pathCostBound,
  pathLength,
  searchWindow,
  smoothPath,
  truncatePath,
} from './pathfinding';
import { pricedGraph } from './priced-route';
import { findRoute, legTarget, routeLength } from './route';
import {
  MOVEMENT_ERRORS,
  type MovementError,
  type PlanMoveOptions,
  type RouteEndCause,
  type RouteInfo,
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
  allowRoute: z.boolean().optional(),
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
 * is `planMove(ctx, actor, payload, { seq, allowPartial: true, allowRoute: true })`. Returns the command-style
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
 *
 * M4.15 (ADR 0048): with `allowRoute` and `balance.movement.route` the steps 4 and 9-11 are
 * `planRoute`: far targets get a coarse route and the first exact leg, `MovePath.route` holds the
 * rest. Combat, AI and loot never pass `allowRoute`.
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
  // 2b. immobile (dead), P4: or no walker at all
  if (ctx.world.has(mover.entity, Immobile) || ctx.world.has(mover.entity, Planted)) {
    return reject(MOVEMENT_ERRORS.immobile);
  }
  // 2c. M4.9: held in place (seated). No search, no credit, no events, the state stays untouched.
  if (ctx.world.has(mover.entity, MoveHold)) return reject(MOVEMENT_ERRORS.held);
  const rules = ctx.content.balance.movement;
  // M4.15: long walks (own `move_to` with the content part `route`).
  const routeRules = parsedOptions.data.allowRoute === true ? rules.route : undefined;
  const walkLimit =
    maxPathLengthM === undefined
      ? rules.max_path_length_m
      : Math.min(rules.max_path_length_m, maxPathLengthM);
  const searchLimit =
    allowPartial === true ? Math.max(walkLimit, rules.max_detour_path_length_m) : walkLimit;
  const { position, start } = mover;
  const grid = options.grid ?? mover.grid;
  // 3. zone rectangle
  if (!isInsideZone(mover.zone, x, z)) return reject(MOVEMENT_ERRORS.out_of_bounds);
  // 4. straight-line distance
  const straight = distance(position.x, position.z, x, z);
  if (straight > (routeRules?.max_length_m ?? rules.max_target_distance_m)) {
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
  // 7. same cell: a straight step, no search (see searchPoints)
  // 8. connectivity: a goal in another walkable region is refused in O(1), without a search.
  //    (A start on a blocked cell has no region; A* decides then.)
  if (goalCell.col !== start.col || goalCell.row !== start.row) {
    const regions = navRegions(mover.grid);
    const startRegion = regions[start.row * grid.cols + start.col] as number;
    const goalRegion = regions[goalCell.row * grid.cols + goalCell.col] as number;
    if (startRegion !== 0 && startRegion !== goalRegion) {
      return reject(MOVEMENT_ERRORS.unreachable);
    }
  }
  // M4.5 (ADR 0016): an explicit speed is fixed; otherwise base speed x SpeedFactor.
  const speed = speedOption ?? factoredSpeed(ctx, mover.entity);
  const path: MovePath = { waypoints: [], speed, seq };
  if (by !== undefined) path.by = by;
  if (speedOption !== undefined) path.fixedSpeed = true;

  // 9b. M4.15 (ADR 0048): long walks replace the length limits of the steps 10 and 11.
  if (routeRules !== undefined) {
    const planned = planRoute(ctx, mover, goal, goalCell, straight, speed, routeRules);
    if (!planned.ok) return reject(planned.reason);
    if (planned.route) path.route = planned.route;
    startPath(ctx, mover.entity, path, planned.points, planned.expanded, false);
    return { ok: true };
  }

  // 9. + 10. budgets and A*, bounded by the search length limit
  const found = searchPoints(ctx, mover.entity, grid, position, goal, searchLimit);
  if (!found.ok) return reject(found.reason);
  // 11. path limits, then walk (replaces a running path without a `stopped`)
  let { points } = found;
  let partial = false;
  if (pathLength(points) > walkLimit) {
    if (allowPartial !== true) return reject(MOVEMENT_ERRORS.detour);
    points = truncatePath(points, walkLimit);
    partial = true;
  }
  if (points.length > rules.max_waypoints) return reject(MOVEMENT_ERRORS.detour);
  startPath(ctx, mover.entity, path, points, found.expanded, partial);
  return { ok: true };
}

/** @internal Stores a freshly planned path, ends keyboard steering and emits `movement.started`. */
export function startPath(
  ctx: SimContext,
  entity: EntityId,
  path: MovePath,
  points: readonly Point2[],
  searchNodes: number,
  partial: boolean,
): void {
  ctx.world.add(entity, MovePath, {
    ...path,
    waypoints: points.slice(1).map((p) => ({ x: p.x, z: p.z })),
  });
  // M4.6 (ADR 0022): every new path (own move_to, combat approach, AI) ends keyboard steering.
  endSteering(ctx, entity, 'superseded');
  ctx.bus.emit('movement.started', {
    entity,
    seq: path.seq,
    points: points.map((p) => ({ x: p.x, z: p.z })),
    speed: path.speed,
    tick: ctx.clock.tick,
    searchNodes,
    ...(partial ? { partial: true } : {}),
    ...routeInfo(path.route, points),
    ...(path.ride ? { ride: true } : {}),
  });
}

/** `{ route }` of an event about a path that starts with `points`; `{}` without a route. */
function routeInfo(route: PathRoute | undefined, points: readonly Point2[]): { route?: RouteInfo } {
  if (!route) return {};
  const { goal, remainingM } = route;
  return { route: { x: goal.x, z: goal.z, remainingM: pathLength(points) + remainingM } };
}

type FoundPoints =
  | { ok: true; points: Point2[]; expanded: number }
  | { ok: false; reason: MovementError; expanded: number };

/**
 * One exact, smoothed path of at most `lengthLimitM` metres from `from` to the walkable point
 * `goal` (steps 9 and 10 of `planMove`; also every leg of a long walk). Pays the expansions from
 * the entity's `SearchCredit` and the zone's tick budget. `lastTry` (M4.15): a leg that must be
 * planned now or never may use `search_nodes_when_busy` nodes whatever is left of both.
 */
function searchPoints(
  ctx: SimContext,
  entity: EntityId,
  grid: NavGrid,
  from: Point2,
  goal: Point2,
  lengthLimitM: number,
  lastTry = false,
): FoundPoints {
  const start = cellAt(grid, from.x, from.z);
  const goalCell = cellAt(grid, goal.x, goal.z);
  if (!start || !goalCell) return { ok: false, reason: MOVEMENT_ERRORS.blocked, expanded: 0 };
  let cells: GridCell[] = [start];
  let expanded = 0;
  if (goalCell.col !== start.col || goalCell.row !== start.row) {
    const { max_search_nodes: cap, search_nodes_when_busy: kept } = ctx.content.balance.movement;
    const allowance = searchAllowance(ctx, entity, lastTry);
    if (allowance.nodes < 1) return { ok: false, reason: MOVEMENT_ERRORS.busy, expanded: 0 };
    // A*, bounded by the length limit (M6.2: windowed around the start)
    const maxCost = pathCostBound(lengthLimitM, grid.cellSize);
    const win = searchWindow(grid, start, maxCost);
    recordWindow(ctx.world, (win.c1 - win.c0 + 1) * (win.r1 - win.r0 + 1));
    // M4.18: first round the ground that hurts. The limits are lengths, not costs: when that way is too long, has too
    // many corners or is not found soon enough, the plain search below decides as if the ground were harmless.
    const avoid = avoidedGroundIn(ctx, entity, grid.zoneId, win);
    // The plain search keeps at least what a busy tick allows, so a short click or the last try of a leg never fails for it.
    const { nodes } = allowance;
    const maxNodes = Math.floor(Math.min(nodes / 2, nodes - kept, cap * AROUND_SEARCH_SHARE));
    let around = 0;
    if (avoid !== undefined && maxNodes >= 1) {
      const careful = profiled(ctx, PATH_SEARCH_SECTION, () =>
        findPath(grid, start, goalCell, { maxNodes, maxCost, avoid }),
      );
      around = careful.expanded;
      if (careful.ok) {
        const points = smoothPath(grid, from, careful.cells, goal, avoid);
        if (
          pathLength(points) <= lengthLimitM &&
          points.length <= ctx.content.balance.movement.max_waypoints
        ) {
          allowance.spend(around);
          return { ok: true, points, expanded: around };
        }
      }
    }
    const result = profiled(ctx, PATH_SEARCH_SECTION, () =>
      findPathOnce(grid, start, goalCell, { maxNodes: allowance.nodes - around, maxCost }),
    );
    expanded = around + result.expanded;
    allowance.spend(expanded);
    if (!result.ok) {
      let reason: MovementError = MOVEMENT_ERRORS.busy;
      if (result.reason === 'unreachable') reason = MOVEMENT_ERRORS.unreachable;
      // The hard cap covers the whole length-bounded search area (content:check), so reaching
      // it means "longer than allowed" too; a smaller credit/zone limit means "try later".
      else if (result.reason === 'too_far' || allowance.nodes >= cap) {
        reason = MOVEMENT_ERRORS.detour;
      }
      return { ok: false, reason, expanded };
    }
    cells = result.cells;
  }
  const points = smoothPath(grid, from, cells, goal);
  // Smoothing never lengthens a path, but the grid cost bound has GRID_PATH_SLACK.
  if (pathLength(points) > lengthLimitM) {
    return { ok: false, reason: MOVEMENT_ERRORS.detour, expanded };
  }
  return { ok: true, points, expanded };
}

/**
 * M4.18: the search round ground that hurts gets at most this share of `max_search_nodes` (and half of what is left), so
 * the plain search after it can still cover nearly the whole area of a path of the longest length.
 */
const AROUND_SEARCH_SHARE = 0.25;

/**
 * What one search of `entity` may expand now: its own credit, the zone backstop and the hard cap
 * (ADR 0008). `spend` books the expansions actually done.
 */
function searchAllowance(
  ctx: SimContext,
  entity: EntityId,
  lastTry = false,
): { nodes: number; spend(expanded: number): void } {
  const rules = ctx.content.balance.movement;
  const cap = rules.max_search_nodes;
  const credit = creditNow(ctx, entity, cap, rules.search_credit_per_s);
  const budget = budgetFor(ctx);
  const zoneLimit =
    budget.used >= rules.search_budget_per_tick
      ? rules.search_nodes_when_busy
      : Number.POSITIVE_INFINITY;
  let nodes = Math.floor(Math.min(cap, credit, zoneLimit));
  if (lastTry) nodes = Math.max(nodes, Math.min(cap, rules.search_nodes_when_busy));
  return {
    nodes,
    spend(expanded) {
      budget.used += expanded;
      ctx.world.add(entity, SearchCredit, {
        nodes: Math.max(0, credit - expanded),
        atMs: ctx.clock.nowMs,
      });
    },
  };
}

type RouteRules = NonNullable<ContentBundle['balance']['movement']['route']>;

/** The zone's coarse graph for the content's tile size. */
function graphOf(content: ContentBundle, grid: NavGrid, rules: RouteRules): RouteGraph {
  const tileCells = Math.max(1, Math.round(rules.tile_m / grid.cellSize));
  return routeGraph(grid, tileCells, hazardGridFor(content, grid.zoneId)?.cells);
}

/** P1: the same for this walker in this tick: with a price of its own on some ground (`registerGroundPrice`) the walk goes round it as a whole. */
function graphFor(ctx: SimContext, entity: EntityId, grid: NavGrid, rules: RouteRules): RouteGraph {
  const graph = graphOf(ctx.content, grid, rules);
  const price = groundPriceIn(ctx, grid.zoneId);
  const extra = price?.extraMetres(ctx, entity) ?? [];
  return price && extra.some((metres) => metres > 0) ? pricedGraph(graph, price, extra) : graph;
}

/**
 * M4.15: builds everything `move_to` needs for `zoneId` ahead of time (walkable regions and, with
 * `balance.movement.route`, the coarse graph). The server calls it when the zone starts, so the
 * first click does not pay for it. Idempotent; without it both are built on first use.
 */
export function prepareNavigation(content: ContentBundle, zoneId: string): void {
  const grid = navGridFor(content, zoneId);
  navRegions(grid);
  const rules = content.balance.movement.route;
  if (rules) graphOf(content, grid, rules);
}

type PlannedRoute =
  | { ok: true; points: Point2[]; expanded: number; route?: PathRoute }
  | { ok: false; reason: MovementError };

/**
 * M4.15 (ADR 0048, docs/modules/movement.md): the walk of an own `move_to` to `goal`:
 * coarse route (`unreachable`, `busy`, longer than `max_length_m` = `too_far`); near targets
 * (straight line up to `max_target_distance_m` and route up to `direct_length_m`) get one exact
 * path as before M4.15; everything else, also a near target whose exact path breaks a limit, gets
 * the first leg and a `PathRoute`.
 */
function planRoute(
  ctx: SimContext,
  mover: Mover,
  goal: Point2,
  goalCell: GridCell,
  straight: number,
  speed: number,
  rules: RouteRules,
): PlannedRoute {
  const { entity, position, grid } = mover;
  const movement = ctx.content.balance.movement;
  const graph = graphFor(ctx, entity, grid, rules);
  // A character on a blocked cell (map change) starts in the part next to it.
  const free = nearestWalkable(grid, position.x, position.z, movement.snap_radius_m);
  const startCell = free ? cellAt(grid, free.x, free.z) : null;
  if (!startCell) return { ok: false, reason: MOVEMENT_ERRORS.unreachable };
  const allowance = searchAllowance(ctx, entity);
  if (allowance.nodes < 1) return { ok: false, reason: MOVEMENT_ERRORS.busy };
  const found = profiled(ctx, ROUTE_SEARCH_SECTION, () =>
    findRoute(
      graph,
      graph.nodeOfCell[startCell.row * grid.cols + startCell.col] as number,
      graph.nodeOfCell[goalCell.row * grid.cols + goalCell.col] as number,
      allowance.nodes,
    ),
  );
  allowance.spend(found.expanded);
  if (!found.ok) {
    return {
      ok: false,
      reason: found.reason === 'limit' ? MOVEMENT_ERRORS.busy : MOVEMENT_ERRORS.unreachable,
    };
  }
  let { expanded } = found;
  const length = routeLength(graph, found.nodes, 1, position, goal);
  if (length > rules.max_length_m) return { ok: false, reason: MOVEMENT_ERRORS.too_far };
  if (straight <= movement.max_target_distance_m && length <= rules.direct_length_m) {
    const exact = searchPoints(ctx, entity, grid, position, goal, movement.max_path_length_m);
    expanded += exact.expanded;
    if (exact.ok && exact.points.length <= movement.max_waypoints) {
      return { ok: true, points: exact.points, expanded };
    }
    if (!exact.ok && exact.reason === MOVEMENT_ERRORS.busy) return exact;
  }
  const leg = planLeg(ctx, entity, grid, position, { goal, nodes: found.nodes, next: 1 }, speed, {
    maxPoints: movement.max_waypoints,
  });
  if (!leg.ok) return leg;
  expanded += leg.expanded;
  return {
    ok: true,
    points: leg.points,
    expanded,
    ...(leg.route ? { route: leg.route } : {}),
  };
}

type PlannedLeg =
  | { ok: true; points: Point2[]; expanded: number; route: PathRoute | undefined }
  | { ok: false; reason: MovementError; expanded: number };

/**
 * M4.15: the next exact leg of a route from `from`: to the farthest node within
 * `min(max_path_length_m, max(leg_min_m, speed × leg_s))` along the route, or to the goal itself.
 * When that takes too long a detour, the next node alone is tried. `route` of the result is what is
 * left after this leg (undefined = it ends at the goal). A leg with more than `maxPoints` corners is
 * cut there and the route goes on from the cut.
 */
function planLeg(
  ctx: SimContext,
  entity: EntityId,
  grid: NavGrid,
  from: Point2,
  route: Pick<PathRoute, 'goal' | 'nodes' | 'next'>,
  speed: number,
  options: { maxPoints: number; lastTry?: boolean },
): PlannedLeg {
  const movement = ctx.content.balance.movement;
  const rules = movement.route;
  if (!rules) return { ok: false, reason: MOVEMENT_ERRORS.detour, expanded: 0 };
  const graph = graphFor(ctx, entity, grid, rules);
  const { goal, nodes, next } = route;
  const limit = Math.max(movement.max_path_length_m, movement.max_detour_path_length_m);
  const legM = Math.min(movement.max_path_length_m, Math.max(rules.leg_min_m, speed * rules.leg_s));
  let target = legTarget(graph, nodes, next, from, goal, legM);
  let found = searchPoints(ctx, entity, grid, from, target.point, limit, options.lastTry);
  let expanded = found.expanded;
  if (!found.ok && found.reason === MOVEMENT_ERRORS.detour && target.next > next) {
    const nearer = legTarget(graph, nodes, next, from, goal, 0);
    if (nearer.next < target.next) {
      target = nearer;
      found = searchPoints(ctx, entity, grid, from, target.point, limit, options.lastTry);
      expanded += found.expanded;
    }
  }
  if (!found.ok) return { ok: false, reason: found.reason, expanded };
  let { points } = found;
  let afterM =
    target.next < nodes.length ? routeLength(graph, nodes, target.next + 1, target.point, goal) : 0;
  let following = target.next;
  if (points.length > options.maxPoints) {
    const cut = Math.max(2, options.maxPoints);
    afterM += pathLength(points.slice(cut - 1));
    points = points.slice(0, cut);
    following = Math.min(following, nodes.length - 1);
  }
  return {
    ok: true,
    points,
    expanded,
    route:
      following < nodes.length ? { goal, nodes, next: following, remainingM: afterM } : undefined,
  };
}

/**
 * @internal M4.15 `movement.route` for one entity: when its long walk has at most
 * `max(refill_min_m, speed × refill_s)` metres of waypoints left, plans the next leg from the point
 * `overlap_m` ahead on the current one (at least a quarter of the refill distance, so the join stays
 * ahead of the owner's figure at high speed), replaces the tail behind that point and emits
 * `movement.extended`. A search refused as `busy` is repeated every tick; in the last tick before the
 * end one more try with `search_nodes_when_busy` nodes, then `endRoute('interrupted')`.
 */
export function extendRoute(ctx: SimContext, entity: EntityId): void {
  const { world, clock, tickMs } = ctx;
  const path = world.get(entity, MovePath);
  const movement = ctx.content.balance.movement;
  const rules = movement.route;
  if (!path?.route || !rules) return;
  const mover = resolveMover(entity, ctx);
  if (!mover) return;
  const { position } = mover;
  const line: Point2[] = [{ x: position.x, z: position.z }, ...path.waypoints];
  const left = pathLength(line);
  const refill = Math.max(rules.refill_min_m, path.speed * rules.refill_s);
  if (left > refill) return;
  const lastTry = left <= (path.speed * tickMs) / 1000;
  // The kept part of the current leg: position … join.
  const kept = truncatePath(line, Math.max(rules.overlap_m, refill / 4));
  const join = kept[kept.length - 1] as Point2;
  const leg = planLeg(ctx, entity, mover.grid, join, path.route, path.speed, {
    maxPoints: movement.max_waypoints - kept.length + 1,
    lastTry,
  });
  if (!leg.ok) {
    if (leg.reason !== MOVEMENT_ERRORS.busy || lastTry) endRoute(ctx, entity, 'interrupted');
    return;
  }
  const points = [...kept, ...leg.points.slice(1)];
  const next: MovePath = { ...path, waypoints: points.slice(1) };
  if (leg.route) next.route = leg.route;
  else delete next.route;
  world.add(entity, MovePath, next);
  ctx.bus.emit('movement.extended', {
    entity,
    seq: path.seq,
    points: points.map((p) => ({ x: p.x, z: p.z })),
    speed: path.speed,
    tick: clock.tick,
    searchNodes: leg.expanded,
    ...routeInfo(leg.route, points),
  });
}

/**
 * M4.15 (ADR 0048): gives up the rest of a long walk: the path keeps its waypoints (the entity
 * finishes the leg it is on) but loses `route`; emits `movement.route_ended`. Called by `locomotion`
 * for every hit dealt or taken (`combat`). Returns false (no event) when the entity walks no route.
 */
export function endRoute(ctx: SimContext, entity: EntityId, reason: RouteEndCause): boolean {
  const { world, clock } = ctx;
  if (!world.exists(entity)) return false;
  const path = world.get(entity, MovePath);
  if (!path?.route) return false;
  const kept: MovePath = { ...path };
  delete kept.route;
  world.add(entity, MovePath, kept);
  const end = path.waypoints[path.waypoints.length - 1] ?? world.get(entity, Position);
  ctx.bus.emit('movement.route_ended', {
    entity,
    seq: path.seq,
    reason,
    x: end?.x ?? 0,
    z: end?.z ?? 0,
    tick: clock.tick,
  });
  return true;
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

/** Turns somebody who stands to a heading (no event). Whoever is `Planted` never turns. */
export function turnTo(world: World, entity: EntityId, heading: number): void {
  const position = world.get(entity, Position);
  if (!position || position.heading === heading || world.has(entity, Planted)) return;
  world.add(entity, Position, { x: position.x, z: position.z, heading });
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

/**
 * M4.5 (ADR 0016, docs/milestones/M4.5.md §6.2): sets the entity's walking speed multiplier
 * (`factor` 1 removes the component). When the entity walks a path that was planned without an
 * explicit speed (`MovePath.fixedSpeed` not set) and the resulting speed differs, the path is
 * re-timed in place: `MovePath.speed` = base x factor (base = `MoveSpeed`, else
 * `player_speed_mps`), waypoints and `seq`/`by` unchanged, and `movement.retimed` is emitted.
 * Returns true when a path was re-timed. No-op (false) for unknown entities and for a factor
 * that is not finite or outside `SPEED_FACTOR_LIMITS` (@ronnage/shared). The composition is the
 * contract of `composeSpeedMps` there: the client predicts with the same expression (M4.15).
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
    factor < SPEED_FACTOR_LIMITS.min ||
    factor > SPEED_FACTOR_LIMITS.max
  ) {
    return false;
  }
  // M7 (ADR 0031 §5): one factor per source; SpeedFactor holds their product in source-id order
  // starting from 1 (client prediction: `composeSpeedMps`), clamped to the range.
  const bySource = { ...(world.get(entity, SpeedSources)?.bySource ?? {}) };
  if (factor === 1) delete bySource[source];
  else bySource[source] = factor;
  const ids = Object.keys(bySource).sort();
  if (ids.length === 0) world.remove(entity, SpeedSources);
  else world.add(entity, SpeedSources, { bySource });
  const product = ids.reduce((acc, id) => acc * (bySource[id] ?? 1), 1);
  const composed = Math.min(SPEED_FACTOR_LIMITS.max, Math.max(SPEED_FACTOR_LIMITS.min, product));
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
  ctx.bus.emit('movement.retimed', {
    entity,
    seq: path.seq,
    points,
    speed,
    tick: ctx.clock.tick,
    ...routeInfo(path.route, points),
  });
  return true;
}

/**
 * M6.2 (ADR 0040, docs/milestones/M6.2.md §6.4): additive public API for other modules (`travel`):
 * moves a living or dead entity with Position + InZone to (x, z) snapped to the nearest walkable
 * cell within `balance.movement.snap_radius_m` (`nearestWalkable`). Stops its path
 * (`stopMoving`, reason `halted`) and active steering (not with `blink`; `stopSteering(..., 'superseded')`, the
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
  // R2.2: keys held down lead on from where a `blink` ends: whoever runs away must not stand still because of it.
  if (reason !== 'blink') stopSteering(ctx, entity, 'superseded');
  const { heading } = position;
  world.add(entity, Position, { x: spot.x, z: spot.z, heading });
  ctx.bus.emit('movement.teleported', { entity, x: spot.x, z: spot.z, heading, reason });
  return { x: spot.x, z: spot.z };
}
