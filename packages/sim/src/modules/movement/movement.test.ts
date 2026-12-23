/**
 * Scenario tests for `movement` (docs/milestones/M2.md §5.3): "given seed 42 + a hand-made map,
 * when move_to/stop commands run, then these events, paths and positions follow".
 */
import type { Balance, ContentBundle, Zone, ZoneMap } from '@ronnage/content-schema';
import { SPEED_FACTOR_LIMITS } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import type { Command, EntityId, SimProfiler, Simulation, TickReport } from '../../core';
import {
  contextOf,
  createTestContent,
  createTestMap,
  createTestSimulation,
  createTestZone,
  eventLog,
  runTicks,
} from '../../testing';
import { InZone, isWalkable, navGridFor, Position, spatialModule } from '../spatial';
import {
  hasLineOfSight,
  Immobile,
  isMoving,
  MOVEMENT_COMMANDS,
  MOVEMENT_ERRORS,
  MovePath,
  MoveSpeed,
  movementModule,
  PATH_SEARCH_SECTION,
  planMove,
  setImmobile,
  setSpeedFactor,
  SpeedFactor,
  speedFactorOf,
  SpeedSources,
  stopMoving,
} from './index';
import { SearchCredit } from './components';

const MODULES = [spatialModule, movementModule];
const OPEN = createTestZone({
  id: 'zone.test_open',
  spawn: { x: 50, z: 50 },
  size: { width: 200, depth: 200 },
});

/** 10 x 6 m: a wall at z 3..3.5 with a 1 m gap at x 8..9. */
const WALL_MAP = createTestMap('map.test_wall', [
  ...Array.from({ length: 6 }, () => '....................'),
  '################..##',
  ...Array.from({ length: 5 }, () => '....................'),
]);

/** 12 x 12 m: a river at x 5..6 with a bridge at z 5..6. */
const RIVER_MAP = createTestMap(
  'map.test_river',
  Array.from({ length: 24 }, (_, row) =>
    row === 10 || row === 11 ? '........................' : '..........##............',
  ),
);

/** 20 x 20 m: a solid block at x, z in 5..15 and a walled-in pocket in the north-west corner. */
const BLOCK_MAP = createTestMap(
  'map.test_block',
  Array.from({ length: 40 }, (_, row) =>
    Array.from({ length: 40 }, (_, col) => {
      const block = col >= 10 && col < 30 && row >= 10 && row < 30;
      const ring = col <= 4 && row <= 4 && (col === 4 || row === 4);
      return block || ring ? '#' : '.';
    }).join(''),
  ),
);

const mapZone = (map: ZoneMap): Zone =>
  createTestZone({ id: `zone.${map.id.slice('map.'.length)}`, spawn: { x: 0.25, z: 0.25 }, map });

interface SimOptions {
  movement?: Partial<Balance['movement']>;
  profiler?: SimProfiler;
}

function contentWith(options: SimOptions = {}): ContentBundle {
  const base = createTestContent();
  const zones = [OPEN, ...[WALL_MAP, RIVER_MAP, BLOCK_MAP].map(mapZone)];
  return createTestContent({
    zones: Object.fromEntries(zones.map((z) => [z.id, z])),
    maps: Object.fromEntries([WALL_MAP, RIVER_MAP, BLOCK_MAP].map((m) => [m.id, m])),
    balance: { ...base.balance, movement: { ...base.balance.movement, ...options.movement } },
  });
}

function newSim(options: SimOptions = {}): Simulation {
  return createTestSimulation({
    modules: MODULES,
    seed: 42,
    content: contentWith(options),
    ...(options.profiler ? { profiler: options.profiler } : {}),
  });
}

/** A mobile entity (what presence.spawn creates, minus Player). */
function place(sim: Simulation, x: number, z: number, zoneId = OPEN.id): EntityId {
  const entity = sim.world.createEntity();
  sim.world.add(entity, Position, { x, z, heading: 0 });
  sim.world.add(entity, InZone, { zoneId });
  return entity;
}

const moveTo = (actor: EntityId | null, x: number, z: number, seq?: number): Command => ({
  type: MOVEMENT_COMMANDS.moveTo,
  actor,
  payload: seq === undefined ? { x, z } : { x, z, seq },
});
const stop = (actor: EntityId | null, payload: unknown = {}): Command => ({
  type: MOVEMENT_COMMANDS.stop,
  actor,
  payload,
});

const movementEvents = (reports: readonly TickReport[]) =>
  eventLog(reports).filter((e) => e.type.startsWith('movement.'));

const pos = (sim: Simulation, entity: EntityId) => sim.world.require(entity, Position);

/** Steps until the entity stops (or `max` ticks), recording the position after every tick. */
function walk(sim: Simulation, entity: EntityId, max = 200) {
  const reports: TickReport[] = [];
  const trail: { x: number; z: number }[] = [];
  do {
    reports.push(sim.step());
    const { x, z } = pos(sim, entity);
    trail.push({ x, z });
  } while (isMoving(sim.world, entity) && reports.length < max);
  return { reports, trail };
}

function polylineLength(points: readonly { x: number; z: number }[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.sqrt(
      (points[i]!.x - points[i - 1]!.x) ** 2 + (points[i]!.z - points[i - 1]!.z) ** 2,
    );
  }
  return total;
}

describe('movement.move_to on an open zone', () => {
  it('given seed 42 and 5 m/s at 10 Hz, walks 0.5 m per tick and arrives on the exact tick', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    sim.enqueue(moveTo(e, 20, 10, 7));
    const first = sim.step();

    expect(first.commands.map((c) => c.result)).toEqual([{ ok: true }]);
    const [started] = movementEvents([first]);
    expect(started).toMatchObject({
      type: 'movement.started',
      payload: {
        entity: e,
        seq: 7,
        points: [
          { x: 10, z: 10 },
          { x: 20, z: 10 },
        ],
        speed: 5,
        tick: 1,
      },
    });
    expect(started?.type === 'movement.started' && started.payload.searchNodes).toBeGreaterThan(0);
    // The planned tick already moved the entity (commands run before movement.advance).
    expect(pos(sim, e)).toEqual({ x: 10.5, z: 10, heading: Math.PI / 2 });
    expect(sim.world.get(e, MovePath)).toEqual({ waypoints: [{ x: 20, z: 10 }], speed: 5, seq: 7 });

    const reports = runTicks(sim, 19);
    expect(reports.at(-2)?.events).toEqual([]);
    expect(reports.at(-1)?.tick).toBe(20);
    expect(movementEvents(reports)).toEqual([
      {
        type: 'movement.stopped',
        payload: { entity: e, reason: 'arrived', x: 20, z: 10, heading: Math.PI / 2 },
      },
    ]);
    expect(isMoving(sim.world, e)).toBe(false);
    expect(runTicks(sim, 3).flatMap((r) => r.events)).toEqual([]);
    expect(pos(sim, e)).toEqual({ x: 20, z: 10, heading: Math.PI / 2 });
  });

  it.each([
    ['+Z (south)', 50, 60, 0],
    ['+X (east)', 60, 50, Math.PI / 2],
    ['-X (west)', 40, 50, -Math.PI / 2],
    ['-Z (north)', 50, 40, Math.PI],
  ])('faces %s with heading atan2(dx, dz)', (_, x, z, heading) => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(moveTo(e, x, z));
    sim.step();
    expect(pos(sim, e).heading).toBeCloseTo(heading, 12);
  });

  it('defaults seq to 0', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    sim.enqueue(moveTo(e, 12, 10));
    const report = sim.step();
    expect(movementEvents([report])[0]).toMatchObject({ payload: { seq: 0 } });
    expect(sim.world.get(e, MovePath)?.seq).toBe(0);
  });

  it('given a new move_to while walking, replaces the path without a stopped event', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    sim.enqueue(moveTo(e, 20, 10, 1));
    runTicks(sim, 2);
    sim.enqueue(moveTo(e, 11, 15, 2));
    const { reports } = walk(sim, e);
    const events = movementEvents(reports);
    expect(events.map((ev) => ev.type)).toEqual(['movement.started', 'movement.stopped']);
    expect(events[0]).toMatchObject({
      payload: {
        seq: 2,
        points: [
          { x: 11, z: 10 },
          { x: 11, z: 15 },
        ],
      },
    });
    expect(pos(sim, e)).toMatchObject({ x: 11, z: 15 });
  });

  it('given a rejected move while walking, keeps the running path untouched', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    sim.enqueue(moveTo(e, 20, 10, 1));
    sim.step();
    const path = sim.world.get(e, MovePath);
    sim.enqueue(moveTo(e, -5, 10, 2)); // out of bounds
    sim.enqueue(moveTo(e, 150, 10, 3)); // too far
    sim.enqueue(moveTo(e, 10, Number.NaN, 4)); // invalid payload
    const report = sim.step();
    expect(report.commands.map((c) => c.result)).toEqual([
      { ok: false, reason: MOVEMENT_ERRORS.out_of_bounds },
      { ok: false, reason: MOVEMENT_ERRORS.too_far },
      { ok: false, reason: MOVEMENT_ERRORS.invalid_payload },
    ]);
    expect(movementEvents([report])).toEqual([]);
    // The walk itself did not reach a waypoint this tick, so the component is still the same.
    expect(sim.world.get(e, MovePath)).toBe(path);
    walk(sim, e);
    expect(pos(sim, e)).toMatchObject({ x: 20, z: 10 });
  });

  it('given a target at the own position, accepts without searching or emitting', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    sim.enqueue(moveTo(e, 10.005, 10));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(movementEvents([report])).toEqual([]);
    expect(isMoving(sim.world, e)).toBe(false);
  });

  it('given a target at the own position while walking, stops there as arrived', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    sim.enqueue(moveTo(e, 20, 10));
    runTicks(sim, 4);
    const here = pos(sim, e);
    sim.enqueue(moveTo(e, here.x, here.z));
    const report = sim.step();
    expect(movementEvents([report])).toEqual([
      {
        type: 'movement.stopped',
        payload: { entity: e, reason: 'arrived', x: 12, z: 10, heading: Math.PI / 2 },
      },
    ]);
    expect(isMoving(sim.world, e)).toBe(false);
    expect(pos(sim, e)).toEqual(here);
  });

  it('rejects targets outside the zone and too far in a straight line', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    sim.enqueue(moveTo(e, -0.01, 10));
    sim.enqueue(moveTo(e, 10, 200.01));
    sim.enqueue(moveTo(e, 90.01, 10)); // 80.01 m > max_target_distance_m 80
    sim.enqueue(moveTo(e, 90, 10)); // exactly 80 m is allowed
    const report = sim.step();
    expect(report.commands.map((c) => c.result)).toEqual([
      { ok: false, reason: MOVEMENT_ERRORS.out_of_bounds },
      { ok: false, reason: MOVEMENT_ERRORS.out_of_bounds },
      { ok: false, reason: MOVEMENT_ERRORS.too_far },
      { ok: true },
    ]);
  });

  it('accepts a target exactly on the far zone edge', () => {
    const sim = newSim();
    const e = place(sim, 195, 195);
    sim.enqueue(moveTo(e, 200, 200));
    sim.step();
    walk(sim, e);
    expect(pos(sim, e)).toMatchObject({ x: 200, z: 200 });
  });

  it.each([
    ['null actor', null],
    ['destroyed actor', 'destroyed'],
    ['actor without InZone', 'no_zone'],
    ['actor without Position', 'no_position'],
    ['actor in an unknown zone', 'unknown_zone'],
  ] as const)('given a %s, rejects with invalid_actor', (_, kind) => {
    const sim = newSim();
    let actor: EntityId | null = null;
    if (kind !== null) {
      actor = place(sim, 10, 10);
      if (kind === 'destroyed') sim.world.destroyEntity(actor);
      if (kind === 'no_zone') sim.world.remove(actor, InZone);
      if (kind === 'no_position') sim.world.remove(actor, Position);
      if (kind === 'unknown_zone') sim.world.add(actor, InZone, { zoneId: 'zone.nowhere' });
    }
    // invalid_actor wins over a broken payload (check order).
    sim.enqueue(moveTo(actor, Number.NaN, 10));
    sim.enqueue(stop(actor, null));
    const report = sim.step();
    expect(report.commands.map((c) => c.result)).toEqual([
      { ok: false, reason: MOVEMENT_ERRORS.invalid_actor },
      { ok: false, reason: MOVEMENT_ERRORS.invalid_actor },
    ]);
  });

  it.each([
    ['null', null],
    ['string x', { x: '1', z: 2 }],
    ['missing z', { x: 1 }],
    ['NaN', { x: Number.NaN, z: 2 }],
    ['Infinity', { x: 1, z: Number.POSITIVE_INFINITY }],
    ['negative seq', { x: 11, z: 10, seq: -1 }],
    ['fractional seq', { x: 11, z: 10, seq: 1.5 }],
    ['seq above 2^32 - 1', { x: 11, z: 10, seq: 2 ** 32 }],
  ])('given a %s payload, rejects with invalid_payload (before the bounds check)', (_, payload) => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: e, payload });
    expect(sim.step().commands[0]?.result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.invalid_payload,
    });
  });

  it('accepts the largest seq', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    sim.enqueue(moveTo(e, 11, 10, 0xffff_ffff));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(movementEvents([report])[0]).toMatchObject({ payload: { seq: 0xffff_ffff } });
  });
});

describe('movement.stop', () => {
  it('given seed 42 and a walking entity, stops it where it stands', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    sim.enqueue(moveTo(e, 20, 10));
    runTicks(sim, 3);
    sim.enqueue(stop(e, { seq: 5 }));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(movementEvents([report])).toEqual([
      {
        type: 'movement.stopped',
        payload: { entity: e, reason: 'stopped', x: 11.5, z: 10, heading: Math.PI / 2 },
      },
      { type: 'movement.stop_requested', payload: { entity: e } },
    ]);
    expect(isMoving(sim.world, e)).toBe(false);
    runTicks(sim, 5);
    expect(pos(sim, e)).toMatchObject({ x: 11.5, z: 10 });
  });

  it('is idempotent: stopping an idle entity is ok and emits only stop_requested', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    sim.enqueue(stop(e));
    sim.enqueue(stop(e, { seq: 1 }));
    const report = sim.step();
    expect(report.commands.map((c) => c.result)).toEqual([{ ok: true }, { ok: true }]);
    expect(movementEvents([report])).toEqual([
      { type: 'movement.stop_requested', payload: { entity: e } },
      { type: 'movement.stop_requested', payload: { entity: e } },
    ]);
    expect(isMoving(sim.world, e)).toBe(false);
  });

  it.each([
    ['null', null],
    ['negative seq', { seq: -1 }],
    ['string seq', { seq: '1' }],
  ])('given a %s payload, rejects with invalid_payload and keeps walking', (_, payload) => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    sim.enqueue(moveTo(e, 20, 10));
    sim.step();
    sim.enqueue(stop(e, payload));
    expect(sim.step().commands[0]?.result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.invalid_payload,
    });
    expect(isMoving(sim.world, e)).toBe(true);
  });
});

describe('movement on hand-made maps', () => {
  it('given seed 42 and a wall with a gap, detours through the gap and never steps on a wall', () => {
    const sim = newSim();
    const zoneId = mapZone(WALL_MAP).id;
    const grid = navGridFor(sim.content, zoneId);
    const e = place(sim, 1, 1, zoneId);
    sim.enqueue(moveTo(e, 1, 5));
    const { reports, trail } = walk(sim, e);

    const started = movementEvents(reports)[0];
    if (started?.type !== 'movement.started') throw new Error('started expected');
    const { points } = started.payload;
    expect(points.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < points.length; i++) {
      expect(hasLineOfSight(grid, points[i - 1]!, points[i]!)).toBe(true);
    }
    for (const p of trail) expect(isWalkable(grid, p.x, p.z)).toBe(true);
    // The wall row (z 3..3.5) is passed only inside the gap (x 8..9).
    for (const p of trail.filter((q) => q.z > 3 && q.z < 3.5)) {
      expect(p.x).toBeGreaterThanOrEqual(8);
      expect(p.x).toBeLessThanOrEqual(9);
    }
    expect(pos(sim, e)).toMatchObject({ x: 1, z: 5 });
    // Budget carries over corners: exactly 0.5 m along the polyline per tick.
    expect(reports).toHaveLength(Math.ceil(polylineLength(points) / 0.5 - 1e-9));
  });

  it('given a river with one bridge, crosses the river only on the bridge', () => {
    const sim = newSim();
    const zoneId = mapZone(RIVER_MAP).id;
    const e = place(sim, 1, 1, zoneId);
    sim.enqueue(moveTo(e, 11, 11));
    const { trail } = walk(sim, e);
    expect(pos(sim, e)).toMatchObject({ x: 11, z: 11 });
    const onRiver = trail.filter((p) => p.x > 5 && p.x < 6);
    expect(onRiver.length).toBeGreaterThan(0);
    for (const p of onRiver) {
      expect(p.z).toBeGreaterThanOrEqual(5);
      expect(p.z).toBeLessThanOrEqual(6);
    }
  });

  it('given a walled-in target, rejects with unreachable and does not walk', () => {
    const sim = newSim();
    const zoneId = mapZone(BLOCK_MAP).id;
    const e = place(sim, 4, 18, zoneId);
    sim.enqueue(moveTo(e, 1, 1)); // inside the ring in the north-west corner
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: false, reason: MOVEMENT_ERRORS.unreachable });
    expect(movementEvents([report])).toEqual([]);
    expect(isMoving(sim.world, e)).toBe(false);
  });

  it('given the hard node cap, rejects a search that needs more expansions as detour', () => {
    // content:check keeps the real cap above the length-bounded search area, so reaching it
    // means "longer than allowed" (M4.2: detour), never "no path".
    const sim = newSim({ movement: { max_search_nodes: 5, search_credit_per_s: 1000 } });
    const e = place(sim, 10, 10);
    sim.enqueue(moveTo(e, 10.6, 10)); // 2 cells away: 2 expansions
    runTicks(sim, 1); // refill the credit
    sim.enqueue(moveTo(e, 20, 10)); // 20 cells away
    const report = sim.step();
    expect(report.commands.map((c) => c.result)).toEqual([
      { ok: false, reason: MOVEMENT_ERRORS.detour },
    ]);
  });

  it('given a walled-in target, answers unreachable without searching (region check)', () => {
    const sections: string[] = [];
    const profiler: SimProfiler = {
      measure(section, fn) {
        sections.push(section);
        return fn();
      },
    };
    const sim = newSim({ profiler });
    const e = place(sim, 4, 18, mapZone(BLOCK_MAP).id);
    sim.enqueue(moveTo(e, 1, 1));
    expect(sim.step().commands[0]?.result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.unreachable,
    });
    expect(sections).toEqual([]);
  });

  it('given a detour longer than the search limit, proves detour within the bounded area', () => {
    const zoneId = mapZone(WALL_MAP).id;
    const sim = newSim({ movement: { max_path_length_m: 8, max_detour_path_length_m: 8 } });
    const e = place(sim, 1, 1, zoneId);
    sim.enqueue(moveTo(e, 1, 5)); // 4 m straight, ~15 m around the wall: > 8 m x 1.1
    expect(sim.step().commands[0]?.result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.detour,
    });
  });

  it('snaps a blocked target within snap_radius_m to the nearest walkable cell centre', () => {
    const sim = newSim();
    const zoneId = mapZone(BLOCK_MAP).id;
    const e = place(sim, 2, 10, zoneId);
    // (5.3, 10) is in the block; the centres (4.75, 9.75) and (4.75, 10.25) tie -> lower index.
    sim.enqueue(moveTo(e, 5.3, 10, 9));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    const started = movementEvents([report])[0];
    expect(started?.type === 'movement.started' && started.payload.points.at(-1)).toEqual({
      x: 4.75,
      z: 9.75,
    });
  });

  it('rejects a blocked target without a walkable cell within snap_radius_m as blocked', () => {
    const sim = newSim();
    const zoneId = mapZone(BLOCK_MAP).id;
    const e = place(sim, 2, 10, zoneId);
    sim.enqueue(moveTo(e, 10, 10)); // 5 m deep inside the block
    const noSnap = newSim({ movement: { snap_radius_m: 0 } });
    const f = place(noSnap, 2, 10, zoneId);
    noSnap.enqueue(moveTo(f, 5.3, 10));
    expect(sim.step().commands[0]?.result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.blocked,
    });
    expect(noSnap.step().commands[0]?.result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.blocked,
    });
  });

  it('rejects a detour longer than the search limit or with too many waypoints as detour', () => {
    const zoneId = mapZone(WALL_MAP).id;
    // The grid bound (12 m x GRID_PATH_SLACK) lets A* find the ~15 m path; the smoothed length
    // check refuses it.
    const short = newSim({ movement: { max_path_length_m: 12, max_detour_path_length_m: 12 } });
    const a = place(short, 1, 1, zoneId);
    short.enqueue(moveTo(a, 1, 5)); // 4 m straight, ~15 m around the wall
    short.enqueue(moveTo(a, 6, 1)); // 5 m straight, no wall in between
    expect(short.step().commands.map((c) => c.result)).toEqual([
      { ok: false, reason: MOVEMENT_ERRORS.detour },
      { ok: true },
    ]);

    const few = newSim({ movement: { max_waypoints: 2 } });
    const b = place(few, 1, 1, zoneId);
    few.enqueue(moveTo(b, 1, 5));
    few.enqueue(moveTo(b, 6, 1));
    expect(few.step().commands.map((c) => c.result)).toEqual([
      { ok: false, reason: MOVEMENT_ERRORS.detour },
      { ok: true },
    ]);
  });
});

describe('movement search budget', () => {
  it('given seed 42, limits searches to search_nodes_when_busy once the tick budget is used, resets next tick', () => {
    const sim = newSim({ movement: { search_budget_per_tick: 10, search_nodes_when_busy: 5 } });
    const a = place(sim, 10, 10);
    const b = place(sim, 30, 30);
    const c = place(sim, 50, 50);
    sim.enqueue(moveTo(a, 20, 10)); // 20 cells straight: 21 expansions, still allowed
    sim.enqueue(moveTo(b, 31, 30)); // budget used up, but 3 expansions <= 5: a short click works
    sim.enqueue(moveTo(c, 55, 50)); // 11 expansions > 5: busy
    sim.enqueue(moveTo(c, 50.1, 50)); // same cell: no search, never busy
    const first = sim.step();
    expect(first.commands.map((r) => r.result)).toEqual([
      { ok: true },
      { ok: true },
      { ok: false, reason: MOVEMENT_ERRORS.busy },
      { ok: true },
    ]);
    const started = movementEvents([first]).filter((e) => e.type === 'movement.started');
    expect(started.map((e) => e.type === 'movement.started' && e.payload.searchNodes)).toEqual([
      21, 3, 0,
    ]);

    sim.enqueue(moveTo(c, 55, 50));
    expect(sim.step().commands[0]?.result).toEqual({ ok: true });
  });

  it('counts failed searches against the budget too', () => {
    const sim = newSim({
      movement: { search_budget_per_tick: 10, search_nodes_when_busy: 5, max_search_nodes: 12 },
    });
    const a = place(sim, 10, 10);
    const b = place(sim, 30, 30);
    sim.enqueue(moveTo(a, 20, 10)); // needs 21 > the hard cap 12 -> detour, 12 expansions used
    sim.enqueue(moveTo(b, 35, 30)); // needs 11 > 5
    expect(sim.step().commands.map((c) => c.result)).toEqual([
      { ok: false, reason: MOVEMENT_ERRORS.detour },
      { ok: false, reason: MOVEMENT_ERRORS.busy },
    ]);
  });

  it('given an actor out of search credit, refuses only its searches as busy until the credit refills', () => {
    // Credit: 50 nodes, refilled at 100 nodes/s = 10 per 100 ms tick.
    const sim = newSim({ movement: { max_search_nodes: 50, search_credit_per_s: 100 } });
    const a = place(sim, 10, 10);
    const b = place(sim, 30, 30);
    sim.enqueue(moveTo(a, 20, 10)); // 21 -> 29 left
    sim.enqueue(moveTo(a, 0, 10)); // 21 -> 8 left
    sim.enqueue(moveTo(a, 15, 10)); // needs 11 > 8: busy (not detour: the cap was not the limit)
    sim.enqueue(moveTo(b, 35, 30)); // another actor: own full credit
    expect(sim.step().commands.map((c) => c.result)).toEqual([
      { ok: true },
      { ok: true },
      { ok: false, reason: MOVEMENT_ERRORS.busy },
      { ok: true },
    ]);
    runTicks(sim, 4); // +40 nodes of credit
    const { x, z } = pos(sim, a);
    sim.enqueue(moveTo(a, x + 5, z)); // 11 expansions
    expect(sim.step().commands[0]?.result).toEqual({ ok: true });
  });

  it('given three actors spamming expensive searches every tick, never refuses another actor’s short move', () => {
    // 60 x 30 m with a wall at z = 15 m open only at both ends. The attackers click 4 m across
    // the wall from its middle: the detour (~60 m) is longer than both path limits (40 m), so
    // every such search explores the whole length-bounded area before answering detour.
    const fence = createTestMap(
      'map.test_fence',
      Array.from({ length: 60 }, (_, row) =>
        row === 30 ? '.' + '#'.repeat(118) + '.' : '.'.repeat(120),
      ),
    );
    const fenceZone = mapZone(fence);
    const base = createTestContent();
    const movement = {
      ...base.balance.movement,
      max_path_length_m: 40,
      max_detour_path_length_m: 40,
      max_search_nodes: 7000,
      search_credit_per_s: 5000,
      search_budget_per_tick: 3000,
      search_nodes_when_busy: 50,
    };
    const sim = createTestSimulation({
      modules: MODULES,
      content: createTestContent({
        zones: { [fenceZone.id]: fenceZone },
        maps: { [fence.id]: fence },
        balance: { ...base.balance, movement },
      }),
    });
    const attackers = [28, 30, 32].map((x) => place(sim, x, 13, fenceZone.id));
    const victim = place(sim, 10, 5, fenceZone.id);
    const attackerResults: string[] = [];
    for (let tick = 0; tick < 30; tick++) {
      for (const attacker of attackers) {
        const { x } = pos(sim, attacker);
        sim.enqueue(moveTo(attacker, x, 17));
      }
      const { x, z } = pos(sim, victim);
      sim.enqueue(moveTo(victim, tick % 2 === 0 ? x + 3 : x - 3, z));
      const report = sim.step();
      const results = report.commands.map((c) => c.result);
      expect(results.at(-1), `victim at tick ${tick}`).toEqual({ ok: true });
      for (const r of results.slice(0, 3)) attackerResults.push(r.ok ? 'ok' : r.reason);
    }
    expect(new Set(attackerResults)).toEqual(new Set(['detour', 'busy']));
    // Each attacker is held to its own credit (one full search, then 500 nodes per tick) and the
    // zone budget: most of the 90 attempts are refused cheaply.
    expect(attackerResults.filter((r) => r === 'detour').length).toBeLessThanOrEqual(12);
  });

  it('keeps budgets of two simulations apart', () => {
    const one = newSim({ movement: { search_budget_per_tick: 10, search_nodes_when_busy: 1 } });
    const two = newSim({ movement: { search_budget_per_tick: 10, search_nodes_when_busy: 1 } });
    const a = place(one, 10, 10);
    const b = place(two, 10, 10);
    one.enqueue(moveTo(a, 20, 10));
    two.enqueue(moveTo(b, 20, 10));
    expect(one.step().commands[0]?.result).toEqual({ ok: true });
    expect(two.step().commands[0]?.result).toEqual({ ok: true });
  });
});

describe('movement profiling and determinism', () => {
  const script = (sim: Simulation) => {
    const zoneId = mapZone(WALL_MAP).id;
    const a = place(sim, 1, 1, zoneId);
    const b = place(sim, 9, 5, zoneId);
    const reports: TickReport[] = [];
    for (let tick = 1; tick <= 60; tick++) {
      if (tick === 1) sim.enqueue(moveTo(a, 1, 5, 1));
      if (tick === 1) sim.enqueue(moveTo(b, 9.1, 5.1, 1)); // same cell: no search
      if (tick === 3) sim.enqueue(moveTo(b, 2, 0.5, 2));
      if (tick === 3) sim.enqueue(moveTo(b, -1, 0, 3)); // out of bounds: no search
      if (tick === 10) sim.enqueue(stop(a));
      if (tick === 12) sim.enqueue(moveTo(a, 9, 1, 4));
      reports.push(sim.step());
    }
    return { reports, positions: [pos(sim, a), pos(sim, b)] };
  };

  it('given seed 42 and the same commands, two runs produce identical reports', () => {
    const first = script(newSim());
    const second = script(newSim());
    expect(second).toEqual(first);
    expect(movementEvents(first.reports).map((e) => e.type)).toContain('movement.stopped');
  });

  it('calls the profiler once per A* search and never changes results', () => {
    const sections: string[] = [];
    const profiler: SimProfiler = {
      measure(section, fn) {
        sections.push(section);
        return fn();
      },
    };
    const profiled = script(newSim({ profiler }));
    expect(sections).toEqual([PATH_SEARCH_SECTION, PATH_SEARCH_SECTION, PATH_SEARCH_SECTION]);
    expect(profiled).toEqual(script(newSim()));
  });
});

describe('planMove (M3)', () => {
  it('given seed 42, plans like move_to and stores speed, seq and by in MovePath', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    const result = planMove(
      contextOf(sim),
      e,
      { x: 20, z: 10 },
      { seq: 3, speed: 2, by: 'combat' },
    );
    expect(result).toEqual({ ok: true });
    expect(sim.world.get(e, MovePath)).toEqual({
      waypoints: [{ x: 20, z: 10 }],
      speed: 2,
      seq: 3,
      by: 'combat',
      fixedSpeed: true,
    });
    const report = sim.step();
    expect(movementEvents([report])[0]).toMatchObject({
      type: 'movement.started',
      payload: {
        entity: e,
        seq: 3,
        speed: 2,
        points: [
          { x: 10, z: 10 },
          { x: 20, z: 10 },
        ],
      },
    });
    // 2 m/s at 10 Hz: 0.2 m per tick
    expect(pos(sim, e).x).toBeCloseTo(10.2, 9);
  });

  it('given no options, uses seq 0 and no by; move_to never sets by', () => {
    const sim = newSim();
    const a = place(sim, 10, 10);
    const b = place(sim, 10, 20);
    expect(planMove(contextOf(sim), a, { x: 15, z: 10 })).toEqual({ ok: true });
    sim.enqueue(moveTo(b, 15, 20));
    sim.step();
    expect(sim.world.get(a, MovePath)).not.toHaveProperty('by');
    expect(sim.world.get(a, MovePath)?.seq).toBe(0);
    expect(sim.world.get(b, MovePath)).not.toHaveProperty('by');
  });

  it('given MoveSpeed, uses it for move_to and planMove; an explicit speed wins', () => {
    const sim = newSim();
    const a = place(sim, 10, 10);
    const b = place(sim, 10, 20);
    sim.world.add(a, MoveSpeed, { mps: 3 });
    sim.world.add(b, MoveSpeed, { mps: 3 });
    sim.enqueue(moveTo(a, 20, 10));
    sim.step();
    expect(sim.world.get(a, MovePath)?.speed).toBe(3);
    planMove(contextOf(sim), b, { x: 20, z: 20 }, { speed: 1.5 });
    expect(sim.world.get(b, MovePath)?.speed).toBe(1.5);
  });

  it('without MoveSpeed, defaults to player_speed_mps', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    planMove(contextOf(sim), e, { x: 20, z: 10 });
    expect(sim.world.get(e, MovePath)?.speed).toBe(5);
  });

  it('given maxPathLengthM shorter than the detour, rejects with detour; the default allows it', () => {
    const zoneId = mapZone(WALL_MAP).id;
    const sim = newSim();
    const e = place(sim, 1, 1, zoneId);
    // 4 m straight, ~15 m around the wall
    expect(planMove(contextOf(sim), e, { x: 1, z: 5 }, { maxPathLengthM: 8 })).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.detour,
    });
    expect(isMoving(sim.world, e)).toBe(false);
    expect(planMove(contextOf(sim), e, { x: 1, z: 5 }, { maxPathLengthM: 40 })).toEqual({
      ok: true,
    });
  });

  it('given maxPathLengthM above max_path_length_m, keeps the balance limit', () => {
    const zoneId = mapZone(WALL_MAP).id;
    const sim = newSim({ movement: { max_path_length_m: 8 } });
    const e = place(sim, 1, 1, zoneId);
    expect(planMove(contextOf(sim), e, { x: 1, z: 5 }, { maxPathLengthM: 100 })).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.detour,
    });
  });

  it.each([
    ['NaN target', { x: Number.NaN, z: 1 }, {}],
    ['negative seq', { x: 20, z: 10 }, { seq: -1 }],
    ['zero speed', { x: 20, z: 10 }, { speed: 0 }],
    ['infinite speed', { x: 20, z: 10 }, { speed: Number.POSITIVE_INFINITY }],
    ['zero maxPathLengthM', { x: 20, z: 10 }, { maxPathLengthM: 0 }],
  ])('rejects %s as invalid_payload', (_, target, options) => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    expect(planMove(contextOf(sim), e, target, options)).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.invalid_payload,
    });
  });

  it('rejects an unknown entity as invalid_actor', () => {
    const sim = newSim();
    expect(planMove(contextOf(sim), 99, { x: 1, z: 1 })).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.invalid_actor,
    });
  });
});

describe('Immobile (M3)', () => {
  it('rejects move_to and planMove with immobile after the payload check; stop stays ok', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    setImmobile(sim.world, e, true, 'vitals');
    expect(sim.world.get(e, Immobile)).toEqual({ by: 'vitals' });
    sim.enqueue(moveTo(e, 20, 10));
    sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: e, payload: { x: 'a', z: 1 } });
    sim.enqueue(stop(e));
    const report = sim.step();
    expect(report.commands.map((c) => c.result)).toEqual([
      { ok: false, reason: MOVEMENT_ERRORS.immobile },
      { ok: false, reason: MOVEMENT_ERRORS.invalid_payload },
      { ok: true },
    ]);
    expect(planMove(contextOf(sim), e, { x: 20, z: 10 }, { by: 'ai' })).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.immobile,
    });
    expect(isMoving(sim.world, e)).toBe(false);
  });

  it('given setImmobile(false), move_to works again', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    setImmobile(sim.world, e, true, 'vitals');
    setImmobile(sim.world, e, false, 'vitals');
    expect(sim.world.has(e, Immobile)).toBe(false);
    sim.enqueue(moveTo(e, 20, 10));
    expect(sim.step().commands[0]?.result).toEqual({ ok: true });
  });

  it('given a path running when Immobile is set, the path keeps running until stopMoving', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    sim.enqueue(moveTo(e, 20, 10));
    sim.step();
    setImmobile(sim.world, e, true, 'vitals');
    sim.step();
    expect(isMoving(sim.world, e)).toBe(true);
  });
});

describe('stopMoving (M3)', () => {
  it('given a walking entity, removes the path and emits stopped with reason halted', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    sim.enqueue(moveTo(e, 20, 10));
    sim.step();
    expect(stopMoving(contextOf(sim), e)).toBe(true);
    expect(isMoving(sim.world, e)).toBe(false);
    const report = sim.step();
    expect(movementEvents([report])).toEqual([
      {
        type: 'movement.stopped',
        payload: { entity: e, reason: 'halted', x: 10.5, z: 10, heading: Math.PI / 2 },
      },
    ]);
    expect(pos(sim, e)).toMatchObject({ x: 10.5, z: 10 });
  });

  it('is idempotent: an idle or unknown entity returns false without an event', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    expect(stopMoving(contextOf(sim), e)).toBe(false);
    expect(stopMoving(contextOf(sim), 99, 'stopped')).toBe(false);
    expect(movementEvents([sim.step()])).toEqual([]);
  });

  it('passes an explicit reason through', () => {
    const sim = newSim();
    const e = place(sim, 10, 10);
    sim.enqueue(moveTo(e, 20, 10));
    sim.step();
    stopMoving(contextOf(sim), e, 'stopped');
    expect(movementEvents([sim.step()])[0]).toMatchObject({ payload: { reason: 'stopped' } });
  });
});

describe('partial paths and detour (M4.2, ADR 0012)', () => {
  const zoneId = mapZone(WALL_MAP).id;
  // From (1, 1) to (1, 5): 4 m straight, ~15.7 m around the wall through the gap at x 8..9.
  const WALK = 6;
  const SEARCH = 20;

  function startedOf(reports: readonly TickReport[]) {
    const started = movementEvents(reports).find((e) => e.type === 'movement.started');
    if (started?.type !== 'movement.started') throw new Error('started expected');
    return started.payload;
  }

  it('given a shortest path between the walk and the search limit, walks its first walk-limit metres as partial', () => {
    const sim = newSim({
      movement: { max_path_length_m: WALK, max_detour_path_length_m: SEARCH },
    });
    const grid = navGridFor(sim.content, zoneId);
    const e = place(sim, 1, 1, zoneId);
    sim.enqueue(moveTo(e, 1, 5, 7));
    const first = sim.step();
    expect(first.commands[0]?.result).toEqual({ ok: true });
    const started = startedOf([first]);
    expect(started.partial).toBe(true);
    expect(started.seq).toBe(7);
    expect(polylineLength(started.points)).toBeCloseTo(WALK, 6);
    for (let i = 1; i < started.points.length; i++) {
      expect(hasLineOfSight(grid, started.points[i - 1]!, started.points[i]!)).toBe(true);
    }
    const end = started.points.at(-1)!;
    expect(isWalkable(grid, end.x, end.z)).toBe(true);
    // The cut point lies before the gap, still south of the wall.
    expect(end.z).toBeLessThan(3);
    expect(sim.world.get(e, MovePath)?.waypoints.at(-1)).toEqual(end);
    const { trail } = walk(sim, e);
    for (const p of trail) expect(isWalkable(grid, p.x, p.z)).toBe(true);
    expect(pos(sim, e)).toMatchObject(end);
  });

  it('omits partial when the whole path fits the walk limit', () => {
    const sim = newSim({
      movement: { max_path_length_m: WALK, max_detour_path_length_m: SEARCH },
    });
    const e = place(sim, 1, 1, zoneId);
    sim.enqueue(moveTo(e, 6, 1));
    const started = startedOf([sim.step()]);
    expect(started).not.toHaveProperty('partial');
    expect(started.points.at(-1)).toEqual({ x: 6, z: 1 });
  });

  it('given planMove without allowPartial (combat, AI), refuses the same detour as detour', () => {
    const sim = newSim({
      movement: { max_path_length_m: WALK, max_detour_path_length_m: SEARCH },
    });
    const e = place(sim, 1, 1, zoneId);
    expect(planMove(contextOf(sim), e, { x: 1, z: 5 })).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.detour,
    });
    expect(isMoving(sim.world, e)).toBe(false);
    expect(planMove(contextOf(sim), e, { x: 1, z: 5 }, { allowPartial: true })).toEqual({
      ok: true,
    });
  });

  it('given maxPathLengthM with allowPartial, cuts at the tighter walk limit', () => {
    const sim = newSim({
      movement: { max_path_length_m: 12, max_detour_path_length_m: SEARCH },
    });
    const e = place(sim, 1, 1, zoneId);
    const ctx = contextOf(sim);
    expect(planMove(ctx, e, { x: 1, z: 5 }, { maxPathLengthM: 5, allowPartial: true })).toEqual({
      ok: true,
    });
    const waypoints = sim.world.require(e, MovePath).waypoints;
    expect(polylineLength([{ x: 1, z: 1 }, ...waypoints])).toBeCloseTo(5, 6);
  });

  it('given a shortest path longer than the search limit, rejects as detour', () => {
    // 12 m x GRID_PATH_SLACK still lets A* find the grid path; the smoothed length (~15.7 m) is
    // above the search limit.
    const sim = newSim({ movement: { max_path_length_m: WALK, max_detour_path_length_m: 12 } });
    const e = place(sim, 1, 1, zoneId);
    sim.enqueue(moveTo(e, 1, 5));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: false, reason: MOVEMENT_ERRORS.detour });
    expect(movementEvents([report])).toEqual([]);
    // A tighter search bound is proved by A* itself (the bounded area runs dry).
    const proved = newSim({ movement: { max_path_length_m: 5, max_detour_path_length_m: 5 } });
    const f = place(proved, 1, 1, zoneId);
    proved.enqueue(moveTo(f, 1, 5));
    expect(proved.step().commands[0]?.result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.detour,
    });
  });

  it('keeps too_far for the straight line, also with allowPartial', () => {
    const sim = newSim({ movement: { max_detour_path_length_m: 200 } });
    const e = place(sim, 10, 10);
    expect(planMove(contextOf(sim), e, { x: 90.01, z: 10 }, { allowPartial: true })).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.too_far,
    });
  });

  it('given more waypoints than max_waypoints after the cut, rejects as detour', () => {
    // The cut path is start, the corner before the gap... at least 3 points > 2.
    const sim = newSim({
      movement: { max_path_length_m: 10, max_detour_path_length_m: SEARCH, max_waypoints: 2 },
    });
    const e = place(sim, 1, 1, zoneId);
    sim.enqueue(moveTo(e, 1, 5));
    expect(sim.step().commands[0]?.result).toEqual({ ok: false, reason: MOVEMENT_ERRORS.detour });
    // A cut on the first segment fits (start + cut point).
    const short = newSim({
      movement: { max_path_length_m: 3, max_detour_path_length_m: SEARCH, max_waypoints: 2 },
    });
    const f = place(short, 1, 1, zoneId);
    short.enqueue(moveTo(f, 1, 5));
    const report = short.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(startedOf([report]).points).toHaveLength(2);
  });

  it('charges the partial search against the own credit like any other search', () => {
    const sim = newSim({
      movement: {
        max_path_length_m: WALK,
        max_detour_path_length_m: SEARCH,
        max_search_nodes: 40,
        search_credit_per_s: 10,
      },
    });
    const e = place(sim, 1, 1, zoneId);
    sim.enqueue(moveTo(e, 1, 5));
    const report = sim.step();
    // The grid detour needs more than 40 expansions: the cap answers detour, the credit is spent.
    expect(report.commands[0]?.result).toEqual({ ok: false, reason: MOVEMENT_ERRORS.detour });
    sim.enqueue(moveTo(e, 6, 1));
    expect(sim.step().commands[0]?.result).toEqual({ ok: false, reason: MOVEMENT_ERRORS.busy });
  });
});

describe('SpeedFactor and re-timing (M4.5, ADR 0016)', () => {
  it('multiplies the speed of new plans: player default and MoveSpeed entities', () => {
    const sim = newSim();
    const ctx = contextOf(sim);
    const player = place(sim, 10, 10);
    const mob = place(sim, 10, 20);
    sim.world.add(mob, MoveSpeed, { mps: 3 });
    expect(setSpeedFactor(ctx, player, 1.4)).toBe(false); // not walking: nothing to re-time
    expect(setSpeedFactor(ctx, mob, 2)).toBe(false);
    expect(speedFactorOf(sim.world, player)).toBe(1.4);
    sim.enqueue(moveTo(player, 30, 10, 1));
    planMove(ctx, mob, { x: 30, z: 20 });
    const report = sim.step();
    expect(sim.world.get(player, MovePath)?.speed).toBeCloseTo(7, 12);
    expect(sim.world.get(player, MovePath)).not.toHaveProperty('fixedSpeed');
    expect(sim.world.get(mob, MovePath)?.speed).toBe(6);
    const started = movementEvents([report]).filter((e) => e.type === 'movement.started');
    expect(started.map((e) => (e.payload as { speed: number }).speed)).toEqual([
      6,
      expect.closeTo(7, 12),
    ]);
  });

  it('factor 1 removes the component; speedFactorOf is 1 without it and for unknown entities', () => {
    const sim = newSim();
    const ctx = contextOf(sim);
    const e = place(sim, 10, 10);
    setSpeedFactor(ctx, e, 1.4);
    expect(sim.world.get(e, SpeedFactor)).toEqual({ factor: 1.4 });
    setSpeedFactor(ctx, e, 1);
    expect(sim.world.has(e, SpeedFactor)).toBe(false);
    expect(speedFactorOf(sim.world, e)).toBe(1);
    expect(speedFactorOf(sim.world, 9999)).toBe(1);
  });

  it('an explicit speed ignores the factor, marks the path fixedSpeed and is never re-timed', () => {
    const sim = newSim();
    const ctx = contextOf(sim);
    const e = place(sim, 10, 10);
    setSpeedFactor(ctx, e, 1.4);
    planMove(ctx, e, { x: 30, z: 10 }, { speed: 1.6, by: 'ai' });
    expect(sim.world.get(e, MovePath)).toMatchObject({ speed: 1.6, fixedSpeed: true, by: 'ai' });
    expect(setSpeedFactor(ctx, e, 1)).toBe(false);
    expect(setSpeedFactor(ctx, e, 2)).toBe(false);
    expect(sim.world.get(e, MovePath)?.speed).toBe(1.6);
    const events = movementEvents([sim.step()]);
    expect(events.filter((ev) => ev.type === 'movement.retimed')).toHaveLength(0);
  });

  it('re-times a running path in place: same waypoints, seq and by, one retimed event, no A*', () => {
    const sections: string[] = [];
    const profiler: SimProfiler = {
      measure(section, fn) {
        sections.push(section);
        return fn();
      },
    };
    const zoneId = mapZone(WALL_MAP).id;
    const sim = newSim({ profiler });
    const ctx = contextOf(sim);
    const e = place(sim, 1, 1, zoneId);
    planMove(ctx, e, { x: 1, z: 5 }, { seq: 7, by: 'combat' }); // around the wall gap
    sim.step();
    sim.step();
    const before = sim.world.require(e, MovePath);
    const credit = sim.world.get(e, SearchCredit);
    const searches = sections.length;
    expect(before.waypoints.length).toBeGreaterThan(1);

    expect(setSpeedFactor(ctx, e, 1.4)).toBe(true);
    const after = sim.world.require(e, MovePath);
    expect(after).not.toBe(before);
    // base x factor, computed exactly like setSpeedFactor does (~7 m/s)
    expect(after).toEqual({ ...before, speed: 5 * 1.4 });
    expect(sim.world.get(e, SearchCredit)).toEqual(credit);
    expect(sections.length).toBe(searches);

    const here = pos(sim, e);
    const events = movementEvents([sim.step()]);
    expect(events.map((ev) => ev.type)).toEqual(['movement.retimed']);
    expect(events[0]?.payload).toEqual({
      entity: e,
      seq: 7,
      points: [{ x: here.x, z: here.z }, ...before.waypoints],
      speed: 5 * 1.4,
      tick: 2,
    });
    // the same factor again: nothing to do
    expect(setSpeedFactor(ctx, e, 1.4)).toBe(false);
  });

  it('a re-timed path arrives sooner, and back to walking it slows down again', () => {
    const walkTicks = (factor: number | null): number => {
      const sim = newSim();
      const ctx = contextOf(sim);
      const e = place(sim, 10, 10);
      planMove(ctx, e, { x: 66, z: 10 });
      sim.step(); // 0.5 m walked
      if (factor !== null) setSpeedFactor(ctx, e, factor);
      return walk(sim, e).reports.length + 1;
    };
    expect(walkTicks(null)).toBe(112); // 56 m at 0.5 m per tick
    expect(walkTicks(1.4)).toBe(1 + Math.ceil(55.5 / 0.7));
    expect(walkTicks(1)).toBe(112);
  });

  it('refuses invalid factors and unknown entities without a change', () => {
    const sim = newSim();
    const ctx = contextOf(sim);
    const e = place(sim, 10, 10);
    planMove(ctx, e, { x: 30, z: 10 });
    for (const bad of [0, 0.05, 6.5, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(setSpeedFactor(ctx, e, bad)).toBe(false);
    }
    expect(sim.world.has(e, SpeedFactor)).toBe(false);
    expect(sim.world.get(e, MovePath)?.speed).toBe(5);
    expect(setSpeedFactor(ctx, 9999, 1.4)).toBe(false);
    expect(movementEvents([sim.step()]).map((ev) => ev.type)).toEqual(['movement.started']);
  });
});

describe('SpeedFactor sources (M7, ADR 0031 §9)', () => {
  it('composes the factor of each source multiplicatively and re-times a running path', () => {
    const sim = newSim();
    const ctx = contextOf(sim);
    const e = place(sim, 10, 10);
    planMove(ctx, e, { x: 60, z: 10 });
    expect(setSpeedFactor(ctx, e, 1.8)).toBe(true); // default source: locomotion
    expect(setSpeedFactor(ctx, e, 0.5, 'effects')).toBe(true);
    expect(speedFactorOf(sim.world, e)).toBeCloseTo(0.9, 12);
    expect(sim.world.get(e, SpeedSources)).toEqual({ bySource: { locomotion: 1.8, effects: 0.5 } });
    expect(sim.world.require(e, MovePath).speed).toBeCloseTo(4.5, 12);
    // Removing one source keeps the other.
    expect(setSpeedFactor(ctx, e, 1)).toBe(true);
    expect(speedFactorOf(sim.world, e)).toBe(0.5);
    expect(setSpeedFactor(ctx, e, 1, 'effects')).toBe(true);
    expect(sim.world.has(e, SpeedFactor)).toBe(false);
    expect(sim.world.has(e, SpeedSources)).toBe(false);
    expect(sim.world.require(e, MovePath).speed).toBe(5);
  });

  it('clamps the product to SPEED_FACTOR_LIMITS', () => {
    const sim = newSim();
    const ctx = contextOf(sim);
    const e = place(sim, 10, 10);
    setSpeedFactor(ctx, e, 0.2, 'effects');
    setSpeedFactor(ctx, e, 0.3);
    expect(speedFactorOf(sim.world, e)).toBe(SPEED_FACTOR_LIMITS.min);
  });
});
