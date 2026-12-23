/**
 * Long walks (M4.15, ADR 0048, docs/milestones/M4.15.md §7.1): coarse route + legs. "Given a zone
 * larger than any single search, when `move_to` points far away, then the entity walks there
 * without a stop and every cause that ends a walk ends the route."
 */
import type { Balance, ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type {
  Command,
  EmittedEvent,
  EntityId,
  SimEvents,
  Simulation,
  TickReport,
} from '../../core';
import {
  contextOf,
  createTestContent,
  createTestMap,
  createTestSimulation,
  createTestZone,
  eventLog,
  runTicks,
  TEST_ROUTE_RULES,
} from '../../testing';
import {
  cellAt,
  InZone,
  isWalkable,
  navGridFor,
  Position,
  routeGraph,
  spatialModule,
} from '../spatial';
import { SearchCredit } from './components';
import {
  endRoute,
  findRoute,
  legTarget,
  MOVEMENT_COMMANDS,
  MOVEMENT_ERRORS,
  MovePath,
  movementModule,
  planMove,
  prepareNavigation,
  routeLength,
  setImmobile,
  setSpeedFactor,
  stopMoving,
  teleport,
} from './index';

const MODULES = [spatialModule, movementModule];

/**
 * 400 x 300 m (800 x 600 cells): walls every 50 m from the north to the south edge, each with one
 * 5 m gap alternating between the top and the bottom, and a closed 10 x 10 m island at (75, 150).
 */
const COLS = 800;
const ROWS = 600;
const MAZE_ROWS = Array.from({ length: ROWS }, (_, row) =>
  Array.from({ length: COLS }, (_unused, col) => {
    if (col > 0 && col % 100 === 0) {
      const top = (col / 100) % 2 === 1;
      const gap = top ? row >= 200 && row < 210 : row >= 400 && row < 410;
      if (!gap) return '#';
    }
    const ring = Math.max(Math.abs(col - 150), Math.abs(row - 300));
    return ring === 10 ? '#' : '.';
  }).join(''),
);
const MAZE_MAP = createTestMap('map.test_maze', MAZE_ROWS);
const MAZE = createTestZone({ id: 'zone.test_maze', spawn: { x: 10, z: 10 }, map: MAZE_MAP });
const OPEN = createTestZone({
  id: 'zone.test_plain',
  spawn: { x: 10, z: 10 },
  size: { width: 1000, depth: 600 },
});

function content(movement: Partial<Balance['movement']> = {}, route = true): ContentBundle {
  const base = createTestContent();
  return createTestContent({
    zones: { [MAZE.id]: MAZE, [OPEN.id]: OPEN },
    maps: { [MAZE_MAP.id]: MAZE_MAP },
    balance: {
      ...base.balance,
      movement: {
        ...base.balance.movement,
        ...(route ? { route: TEST_ROUTE_RULES } : {}),
        ...movement,
      },
    },
  });
}

function newSim(movement: Partial<Balance['movement']> = {}, route = true): Simulation {
  return createTestSimulation({ modules: MODULES, content: content(movement, route) });
}

function place(sim: Simulation, x: number, z: number, zoneId: string = MAZE.id): EntityId {
  const e = sim.world.createEntity();
  sim.world.add(e, Position, { x, z, heading: 0 });
  sim.world.add(e, InZone, { zoneId });
  return e;
}

const moveTo = (actor: EntityId, x: number, z: number, seq = 1): Command => ({
  type: MOVEMENT_COMMANDS.moveTo,
  actor,
  payload: { x, z, seq },
});

function ofType<K extends keyof SimEvents>(
  events: readonly EmittedEvent[],
  type: K,
): SimEvents[K][] {
  return events.flatMap((e) => (e.type === type ? [e.payload as SimEvents[K]] : []));
}

/** Runs one command and returns its result and the tick's report. */
function order(sim: Simulation, command: Command) {
  sim.enqueue(command);
  const report = sim.step();
  return { report, result: report.commands[0]?.result };
}

/** Steps until the entity has no path; checks on the way that it stays on walkable ground. */
function walk(sim: Simulation, e: EntityId, limit: number, zoneId: string = MAZE.id) {
  const grid = navGridFor(sim.content, zoneId);
  const reports: TickReport[] = [];
  let walked = 0;
  let at = sim.world.require(e, Position);
  while (sim.world.has(e, MovePath)) {
    if (reports.length >= limit) throw new Error(`still walking after ${limit} ticks`);
    reports.push(sim.step());
    const to = sim.world.require(e, Position);
    expect(isWalkable(grid, to.x, to.z)).toBe(true);
    walked += Math.hypot(to.x - at.x, to.z - at.z);
    at = to;
  }
  return { reports, walked, events: eventLog(reports) };
}

const FAR = { x: 390, z: 290 };

describe('findRoute and legs (pure)', () => {
  const sim = newSim();
  const grid = navGridFor(sim.content, OPEN.id);
  const graph = routeGraph(grid, 16);
  const nodeAt = (x: number, z: number) => {
    const cell = cellAt(grid, x, z);
    return graph.nodeOfCell[(cell?.row ?? 0) * grid.cols + (cell?.col ?? 0)] as number;
  };

  it('finds the straight chain in the open, with a good length estimate', () => {
    const from = { x: 20, z: 20 };
    const goal = { x: 620, z: 420 };
    const found = findRoute(graph, nodeAt(20, 20), nodeAt(620, 420), 1e6);
    if (!found.ok) throw new Error('route expected');
    const straight = Math.hypot(600, 400);
    const length = routeLength(graph, found.nodes, 1, from, goal);
    expect(length).toBeGreaterThanOrEqual(straight);
    // Without diagonal edges this would be a 1000 m staircase.
    expect(length).toBeLessThan(straight * 1.1);
    expect(findRoute(graph, nodeAt(20, 20), nodeAt(620, 420), 1e6)).toEqual(found);
  });

  it('reports limit, unknown nodes and the trivial route', () => {
    expect(findRoute(graph, 0, graph.size - 1, 5)).toEqual({
      ok: false,
      reason: 'limit',
      expanded: 5,
    });
    expect(findRoute(graph, 0, 1, 0)).toMatchObject({ ok: false, reason: 'limit' });
    expect(findRoute(graph, -1, 1, 10)).toMatchObject({ ok: false, reason: 'unreachable' });
    expect(findRoute(graph, 3, 3, 10)).toEqual({ ok: true, nodes: [3], expanded: 1 });
  });

  it('legTarget takes the farthest node in reach, at least one, and the goal when it is near', () => {
    const goal = { x: 200, z: 4 };
    const nodes = Array.from({ length: 26 }, (_, i) => i);
    const from = { x: 4, z: 4 };
    const leg = legTarget(graph, nodes, 1, from, goal, 64);
    expect(leg.next).toBe(8);
    expect(Math.hypot(leg.point.x - from.x, leg.point.z - from.z)).toBeLessThanOrEqual(64);
    expect(legTarget(graph, nodes, 1, from, goal, 0).next).toBe(1);
    expect(legTarget(graph, nodes, 20, { x: 160, z: 4 }, goal, 64)).toEqual({
      point: goal,
      next: nodes.length,
    });
    expect(legTarget(graph, nodes, 25, from, goal, 1)).toEqual({ point: goal, next: 26 });
  });
});

describe('move_to with balance.movement.route', () => {
  it('answers a near target with one exact path, exactly as without the route rules', () => {
    const start = (route: boolean) => {
      const sim = newSim({}, route);
      const e = place(sim, 20, 20);
      const { report } = order(sim, moveTo(e, 45, 60));
      return ofType(report.events, 'movement.started')[0];
    };
    const withRoute = start(true);
    expect(withRoute?.route).toBeUndefined();
    expect(withRoute?.points).toEqual(start(false)?.points);
  });

  it('walks far beyond the old limits over several legs and arrives at the exact goal', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    const { report, result } = order(sim, moveTo(e, FAR.x, FAR.z, 7));
    expect(result).toEqual({ ok: true });
    const [started] = ofType(report.events, 'movement.started');
    expect(started?.partial).toBeUndefined();
    expect(started?.route).toMatchObject(FAR);
    expect(started?.route?.remainingM).toBeGreaterThan(550);
    const { events, walked } = walk(sim, e, 4000);
    const extended = ofType(events, 'movement.extended');
    expect(extended.length).toBeGreaterThan(8);
    expect(extended.every((x) => x.seq === 7 && x.points.length <= 48)).toBe(true);
    // The estimate falls from leg to leg; the last leg has no route any more.
    expect(extended.at(-1)?.route).toBeUndefined();
    expect(extended.slice(0, -1).every((x) => x.route?.x === FAR.x)).toBe(true);
    expect(walked / (started?.route?.remainingM ?? 0)).toBeGreaterThan(0.85);
    expect(walked / (started?.route?.remainingM ?? 0)).toBeLessThan(1.1);
    // One arrival, nothing in between.
    expect(ofType(events, 'movement.stopped')).toEqual([
      expect.objectContaining({ entity: e, reason: 'arrived', ...FAR }),
    ]);
    expect(ofType(events, 'movement.started')).toEqual([]);
    expect(ofType(events, 'movement.route_ended')).toEqual([]);
  });

  it('walks a route at most 10 % longer than the shortest path', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    order(sim, moveTo(e, FAR.x, FAR.z));
    const { walked } = walk(sim, e, 4000);
    const long = createTestSimulation({
      modules: MODULES,
      content: content(
        {
          max_target_distance_m: 5000,
          max_path_length_m: 5000,
          max_detour_path_length_m: 5000,
          max_search_nodes: 5_000_000,
          max_waypoints: 1000,
        },
        false,
      ),
    });
    const other = place(long, 10, 10);
    order(long, moveTo(other, FAR.x, FAR.z));
    expect(walked).toBeLessThan(walk(long, other, 4000).walked * 1.1);
  });

  it.each([
    ['walking', 1],
    ['running', 1.8],
    ['in super speed', 5.4],
  ])('never stops between legs %s', (_name, factor) => {
    const sim = newSim();
    const e = place(sim, 10, 10, OPEN.id);
    setSpeedFactor(contextOf(sim), e, factor);
    const { report } = order(sim, moveTo(e, 900, 550));
    const total = ofType(report.events, 'movement.started')[0]?.route?.remainingM ?? 0;
    const step = (5 * factor) / 10;
    let at = sim.world.require(e, Position);
    let ticks = 1;
    while (sim.world.has(e, MovePath)) {
      sim.step();
      ticks += 1;
      const to = sim.world.require(e, Position);
      // Full steps until the last one; a corner shortens the straight line a little.
      if (sim.world.has(e, MovePath)) {
        expect(Math.hypot(to.x - at.x, to.z - at.z)).toBeGreaterThan(step * 0.9);
      }
      at = to;
      if (ticks > 3000) throw new Error('never arrived');
    }
    expect([at.x, at.z]).toEqual([900, 550]);
    expect(ticks * step).toBeLessThan(total * 1.05 + step);
  });

  it('refuses an island as unreachable and a route above max_length_m as too_far', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    expect(order(sim, moveTo(e, 75, 150)).result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.unreachable,
    });
    const short = newSim({ route: { ...TEST_ROUTE_RULES, max_length_m: 500 } });
    const other = place(short, 10, 10);
    // 474 m as the crow flies, about 750 m around the walls.
    expect(order(short, moveTo(other, FAR.x, FAR.z)).result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.too_far,
    });
    expect(order(short, moveTo(other, 400, 300)).result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.too_far,
    });
  });

  it('takes a route when the wall makes a near target a long detour', () => {
    const sim = newSim();
    const e = place(sim, 45, 280);
    const { report, result } = order(sim, moveTo(e, 55, 280));
    expect(result).toEqual({ ok: true });
    expect(ofType(report.events, 'movement.started')[0]?.route).toMatchObject({ x: 55, z: 280 });
    walk(sim, e, 1200);
    expect(sim.world.require(e, Position)).toMatchObject({ x: 55, z: 280 });
  });

  it('starts from a blocked cell in the part next to it', () => {
    const sim = newSim();
    const e = place(sim, 50.25, 20);
    expect(order(sim, moveTo(e, 300, 200)).result).toEqual({ ok: true });
    expect(sim.world.get(e, MovePath)?.route).toBeDefined();
  });

  it('answers busy without credit and keeps the running walk', () => {
    const sim = newSim({ search_credit_per_s: 1 });
    const e = place(sim, 10, 10);
    order(sim, moveTo(e, FAR.x, FAR.z, 1));
    sim.world.add(e, SearchCredit, { nodes: 0, atMs: sim.clock.nowMs + 1000 });
    expect(order(sim, moveTo(e, 20, 280, 2)).result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.busy,
    });
    expect(sim.world.get(e, MovePath)).toMatchObject({ seq: 1, route: { goal: FAR } });
  });

  it('keeps the limits of before M4.15 without the route rules', () => {
    const sim = newSim({}, false);
    const e = place(sim, 10, 10);
    expect(order(sim, moveTo(e, FAR.x, FAR.z)).result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.too_far,
    });
  });

  it('never gives a route to planMove of game systems', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    expect(planMove(contextOf(sim), e, FAR, { by: 'combat' })).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.too_far,
    });
  });
});

describe('ending a route', () => {
  function walking(): { sim: Simulation; e: EntityId } {
    const sim = newSim();
    const e = place(sim, 10, 10);
    order(sim, moveTo(e, FAR.x, FAR.z, 3));
    runTicks(sim, 30);
    expect(sim.world.get(e, MovePath)?.route).toBeDefined();
    return { sim, e };
  }

  it.each<[string, (sim: Simulation, e: EntityId) => void]>([
    ['stop', (sim, e) => sim.enqueue({ type: MOVEMENT_COMMANDS.stop, actor: e, payload: {} })],
    [
      'steering',
      (sim, e) =>
        sim.enqueue({ type: MOVEMENT_COMMANDS.steer, actor: e, payload: { angle: 0, seq: 9 } }),
    ],
    ['stopMoving (cast, sit, death)', (sim, e) => void stopMoving(contextOf(sim), e)],
    ['teleport', (sim, e) => void teleport(contextOf(sim), e, 20, 20, 'travel')],
    [
      'an approach of a game system',
      (sim, e) => {
        const at = sim.world.require(e, Position);
        planMove(contextOf(sim), e, { x: at.x + 5, z: at.z }, { by: 'combat' });
      },
    ],
    ['a new near click', (sim, e) => sim.enqueue(moveTo(e, 40, 40, 4))],
  ])('%s ends the whole route silently', (_name, act) => {
    const { sim, e } = walking();
    act(sim, e);
    const events = eventLog(runTicks(sim, 300));
    expect(sim.world.get(e, MovePath)?.route).toBeUndefined();
    expect(ofType(events, 'movement.extended')).toEqual([]);
    expect(ofType(events, 'movement.route_ended')).toEqual([]);
  });

  it('endRoute keeps the current leg: the character walks to its end and stops there', () => {
    const { sim, e } = walking();
    const path = sim.world.require(e, MovePath);
    const end = path.waypoints.at(-1);
    expect(endRoute(contextOf(sim), e, 'combat')).toBe(true);
    expect(endRoute(contextOf(sim), e, 'combat')).toBe(false);
    const kept = sim.world.require(e, MovePath);
    expect(kept.waypoints).toEqual(path.waypoints);
    expect('route' in kept).toBe(false);
    const { events } = walk(sim, e, 300);
    expect(ofType(events, 'movement.route_ended')).toEqual([
      expect.objectContaining({ entity: e, seq: 3, reason: 'combat', ...end }),
    ]);
    expect(ofType(events, 'movement.stopped')[0]).toMatchObject({ reason: 'arrived', ...end });
    expect(endRoute(contextOf(sim), 9999, 'combat')).toBe(false);
  });

  it('a speed change re-times the leg and keeps the route', () => {
    const { sim, e } = walking();
    setSpeedFactor(contextOf(sim), e, 3, 'gm');
    const events = eventLog([sim.step()]);
    const [retimed] = ofType(events, 'movement.retimed');
    expect(retimed).toMatchObject({ seq: 3, speed: 15, route: FAR });
    // 2.5 s ahead at the new speed: the next leg is planned at once and longer.
    expect(ofType(events, 'movement.extended')).toHaveLength(1);
    expect(sim.world.get(e, MovePath)?.route).toBeDefined();
  });

  it('gives up with `interrupted` at the end of the leg when no search is possible', () => {
    const { sim, e } = walking();
    const grid = navGridFor(sim.content, MAZE.id);
    // Without credit the leg waits; a fake graph hole makes even the last try fail.
    const path = sim.world.require(e, MovePath);
    const island = routeGraph(grid, 16).nodeOfCell[300 * grid.cols + 150] as number;
    const route = { ...path.route, goal: { x: 75, z: 150 }, nodes: [island, island], next: 1 };
    sim.world.add(e, MovePath, { ...path, route: { ...route, remainingM: 50 } });
    const { events } = walk(sim, e, 300);
    expect(ofType(events, 'movement.route_ended')).toEqual([
      expect.objectContaining({ entity: e, reason: 'interrupted' }),
    ]);
    expect(ofType(events, 'movement.stopped')).toHaveLength(1);
  });

  it('an immobile character refuses a far click like a near one', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    setImmobile(sim.world, e, true, 'vitals');
    expect(order(sim, moveTo(e, FAR.x, FAR.z)).result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.immobile,
    });
  });
});

describe('budget and determinism', () => {
  it('a leg refused as busy waits and is planned before the end of the current one', () => {
    const sim = newSim({ search_credit_per_s: 400 });
    const e = place(sim, 10, 10, OPEN.id);
    order(sim, moveTo(e, 600, 400));
    sim.world.add(e, SearchCredit, { nodes: 0, atMs: sim.clock.nowMs + 11_000 });
    const { events } = walk(sim, e, 3000, OPEN.id);
    expect(ofType(events, 'movement.route_ended')).toEqual([]);
    expect(ofType(events, 'movement.stopped')).toHaveLength(1);
  });

  /** 100 walkers clicking far within one second (10 per tick). */
  function hundred(): { sim: Simulation; walkers: EntityId[]; reports: TickReport[] } {
    const sim = newSim();
    prepareNavigation(sim.content, MAZE.id);
    const walkers = Array.from({ length: 100 }, (_, i) =>
      place(sim, 5 + (i % 10) * 4, 5 + Math.floor(i / 10) * 4),
    );
    const reports: TickReport[] = [];
    walkers.forEach((e, i) => {
      sim.enqueue(moveTo(e, 360 + (i % 7) * 5, 280 - (i % 11) * 9, i));
      if (i % 10 === 9) reports.push(sim.step());
    });
    return { sim, walkers, reports };
  }

  it('100 walkers all arrive without a refused leg', () => {
    const { sim, walkers, reports } = hundred();
    expect(reports.flatMap((r) => r.commands).every((c) => c.result.ok)).toBe(true);
    const events = eventLog(runTicks(sim, 2500));
    expect(walkers.some((e) => sim.world.has(e, MovePath))).toBe(false);
    expect(ofType(events, 'movement.route_ended')).toEqual([]);
    expect(ofType(events, 'movement.stopped')).toHaveLength(100);
    expect(ofType(events, 'movement.stopped').every((s) => s.reason === 'arrived')).toBe(true);
  });

  it('is deterministic: two runs give the same events and positions', () => {
    const run = () => {
      const { sim, walkers, reports } = hundred();
      const events = eventLog([...reports, ...runTicks(sim, 400)]);
      return JSON.stringify([events, walkers.map((e) => sim.world.get(e, Position))]);
    };
    expect(run()).toBe(run());
  });
});
