/**
 * Scenario tests for keyboard steering in `movement` (M4.6, ADR 0022, docs/milestones/M4.6.md
 * §4.2-§4.4): "given seed 42 + a hand-made map, when steer/move_to/stop commands run, then these
 * steps, events and states follow". Never uses the real game map; the west town wall of
 * zone.greenhollow (blocked x < 25.0 for z 110-170, spawn (60, 140)) is rebuilt synthetically.
 */
import type { ContentBundle, Zone, ZoneMap } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { Command, EmittedEvent, EntityId, Simulation, TickReport } from '../../core';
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
  isMoving,
  MOVEMENT_COMMANDS,
  MOVEMENT_ERRORS,
  MovePath,
  movementModule,
  planMove,
  setImmobile,
  setSpeedFactor,
  Steer,
  steerStateOf,
  steerVelocityOf,
} from './index';

const MODULES = [spatialModule, movementModule];
const OPEN = createTestZone({
  id: 'zone.test_open',
  spawn: { x: 50, z: 50 },
  size: { width: 200, depth: 200 },
});

/**
 * 80 x 180 m replica of the town's west edge: blocked x < 25.0 (cols 0..49) for z 110..170
 * (rows 220..339), walkable everywhere else.
 */
const TOWN_MAP: ZoneMap = createTestMap(
  'map.test_town_wall',
  Array.from({ length: 360 }, (_, row) =>
    row >= 220 && row < 340 ? '#'.repeat(50) + '.'.repeat(110) : '.'.repeat(160),
  ),
);
const TOWN: Zone = createTestZone({
  id: 'zone.test_town_wall',
  spawn: { x: 60, z: 140 },
  map: TOWN_MAP,
});

/** 10 x 10 m with a wall column at x 5.0..5.5 (col 10) over the whole depth. */
const POST_MAP: ZoneMap = createTestMap(
  'map.test_post',
  Array.from({ length: 20 }, () => '..........#.........'),
);
const POST: Zone = createTestZone({ id: 'zone.test_post', spawn: { x: 1, z: 1 }, map: POST_MAP });

function content(): ContentBundle {
  return createTestContent({
    zones: { [OPEN.id]: OPEN, [TOWN.id]: TOWN, [POST.id]: POST },
    maps: { [TOWN_MAP.id]: TOWN_MAP, [POST_MAP.id]: POST_MAP },
  });
}

const newSim = (): Simulation =>
  createTestSimulation({ modules: MODULES, seed: 42, content: content() });

function place(sim: Simulation, x: number, z: number, zoneId = OPEN.id): EntityId {
  const entity = sim.world.createEntity();
  sim.world.add(entity, Position, { x, z, heading: 0 });
  sim.world.add(entity, InZone, { zoneId });
  return entity;
}

const steer = (actor: EntityId | null, angle: number | null, seq: number): Command => ({
  type: MOVEMENT_COMMANDS.steer,
  actor,
  payload: { angle, seq },
});
const raw = (actor: EntityId | null, payload: unknown): Command => ({
  type: MOVEMENT_COMMANDS.steer,
  actor,
  payload,
});
const moveTo = (actor: EntityId, x: number, z: number, seq = 1): Command => ({
  type: MOVEMENT_COMMANDS.moveTo,
  actor,
  payload: { x, z, seq },
});
const stop = (actor: EntityId): Command => ({ type: MOVEMENT_COMMANDS.stop, actor, payload: {} });

const E = 16_384;
const S = 0; // +Z
const W = 49_152;
const NW = 40_960;

const pos = (sim: Simulation, e: EntityId) => sim.world.require(e, Position);
const stateOf = (sim: Simulation, e: EntityId) => steerStateOf(sim.world, e);

function ofType<K extends EmittedEvent['type']>(events: EmittedEvent[], type: K) {
  return events.filter((e): e is Extract<EmittedEvent, { type: K }> => e.type === type);
}
const endReasons = (reports: readonly TickReport[]) =>
  ofType(eventLog(reports), 'movement.steer_ended').map((x) => x.payload.reason);
const steerEvents = (reports: readonly TickReport[]) =>
  eventLog(reports).filter((e) => e.type.startsWith('movement.steer'));

/** Unit-exact position check: both coordinates are multiples of 1/1024 m. */
function expectUnitExact(p: { x: number; z: number }): void {
  expect(Number.isInteger(p.x * 1024)).toBe(true);
  expect(Number.isInteger(p.z * 1024)).toBe(true);
}

describe('movement.steer: stepping', () => {
  it('takes its first step in the command tick, then 0.5 m per tick at 5 m/s, unit-exact', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(steer(e, E, 1));
    const first = sim.step();
    expect(first.commands.map((c) => c.result)).toEqual([{ ok: true }]);
    expect(ofType(first.events, 'movement.steer_started').map((x) => x.payload)).toEqual([
      { entity: e, seq: 1, tick: 1 },
    ]);
    expect(pos(sim, e)).toEqual({ x: 50.5, z: 50, heading: Math.PI / 2 });
    expect(stateOf(sim, e)).toEqual({
      seq: 1,
      angle: E,
      active: true,
      steps: 1,
      moved: true,
      speed: 5,
      tick: 1,
    });
    sim.enqueue(steer(e, E, 1)); // heartbeat
    runTicks(sim, 2);
    expect(pos(sim, e).x).toBe(51.5);
    expect(stateOf(sim, e)?.steps).toBe(3);
    expect(isMoving(sim.world, e)).toBe(true);
    expect(steerVelocityOf(sim.world, e)).toEqual({ vx: 5, vz: 0 });
  });

  it('steps at any angle stay unit-exact and keep the direction table length', () => {
    const sim = newSim();
    const e = place(sim, 100.3, 99.7); // not unit-exact before steering
    sim.enqueue(steer(e, 5_000, 1));
    sim.step();
    expectUnitExact(pos(sim, e));
    for (let i = 0; i < 4; i++) {
      sim.enqueue(steer(e, 5_000, 1));
      const before = pos(sim, e);
      sim.step();
      const after = pos(sim, e);
      expectUnitExact(after);
      expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeCloseTo(0.5, 2);
    }
    const v = steerVelocityOf(sim.world, e);
    expect(Math.hypot(v?.vx ?? 0, v?.vz ?? 0)).toBeCloseTo(5, 3);
  });

  it('a new angle while steering restarts steps without a second steer_started', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(steer(e, E, 1));
    sim.step();
    sim.enqueue(steer(e, S, 2));
    const r = sim.step();
    // Only the per-intent event (combat cancels on it), no second steer_started.
    expect(steerEvents([r]).map((x) => x.type)).toEqual(['movement.steer_intent']);
    expect(stateOf(sim, e)).toMatchObject({ seq: 2, angle: S, active: true, steps: 1 });
    expect(pos(sim, e)).toEqual({ x: 50.5, z: 50.5, heading: 0 });
  });

  it('reads SpeedFactor every tick (run x1.4 = 717 units)', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(steer(e, E, 1));
    sim.step();
    expect(setSpeedFactor(contextOf(sim), e, 1.4)).toBe(false); // no path to re-time
    sim.enqueue(steer(e, E, 1));
    sim.step();
    expect(pos(sim, e).x * 1024 - 50.5 * 1024).toBe(717);
    expect(stateOf(sim, e)?.speed).toBeCloseTo(7, 12);
  });
});

describe('movement.steer: check order and intents', () => {
  it('rejects actor before payload: invalid_actor, then invalid_payload (strict)', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    const ghost = sim.world.createEntity();
    sim.enqueue(raw(null, { angle: 0, seq: 1 }));
    sim.enqueue(raw(ghost, { angle: 0, seq: 1 }));
    sim.enqueue(raw(null, { angle: 99_999, seq: 1 }));
    sim.enqueue(raw(e, { angle: 65_536, seq: 1 }));
    sim.enqueue(raw(e, { angle: 1.5, seq: 1 }));
    sim.enqueue(raw(e, { angle: 0 }));
    sim.enqueue(raw(e, { angle: 0, seq: -1 }));
    sim.enqueue(raw(e, { angle: 0, seq: 1, run: true }));
    sim.enqueue(raw(e, { seq: 1 }));
    const r = sim.step();
    expect(r.commands.map((c) => c.result)).toEqual([
      { ok: false, reason: MOVEMENT_ERRORS.invalid_actor },
      { ok: false, reason: MOVEMENT_ERRORS.invalid_actor },
      { ok: false, reason: MOVEMENT_ERRORS.invalid_actor },
      ...Array.from({ length: 6 }, () => ({ ok: false, reason: MOVEMENT_ERRORS.invalid_payload })),
    ]);
    expect(sim.world.has(e, Steer)).toBe(false);
  });

  it('heartbeats keep the intent; silence ends it exactly after steer_timeout_s (expired)', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(steer(e, E, 1)); // tick 1, heard at 100 ms
    sim.step();
    sim.enqueue(steer(e, E, 1)); // tick 2, heard at 200 ms
    sim.step();
    // 600 ms after the last heartbeat (tick 8) it still steps, at 700 ms (tick 9) it ends
    const quiet = runTicks(sim, 6);
    expect(steerEvents(quiet)).toEqual([]);
    expect(stateOf(sim, e)).toMatchObject({ active: true, steps: 8 });
    expect(pos(sim, e).x).toBe(54);
    const end = sim.step();
    expect(end.tick).toBe(9);
    expect(steerEvents([end]).map((x) => x.payload)).toEqual([
      { entity: e, seq: 1, reason: 'expired', x: 54, z: 50, tick: 9 },
    ]);
    expect(pos(sim, e).x).toBe(54); // no step in the expiry tick
    expect(stateOf(sim, e)).toEqual({
      seq: 1,
      angle: E,
      active: false,
      steps: 8,
      moved: true,
      speed: 5,
      tick: 9,
      ended: 'expired',
    });
    expect(isMoving(sim.world, e)).toBe(false);
    expect(steerVelocityOf(sim.world, e)).toBeNull();
  });

  it('a heartbeat never revives an ended intent; a new seq does', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(steer(e, E, 1));
    runTicks(sim, 8); // expired in tick 8
    expect(stateOf(sim, e)?.active).toBe(false);
    const x = pos(sim, e).x;
    sim.enqueue(steer(e, E, 1));
    const late = sim.step();
    expect(late.commands[0]?.result).toEqual({ ok: true });
    expect(pos(sim, e).x).toBe(x);
    expect(stateOf(sim, e)?.active).toBe(false);
    sim.enqueue(steer(e, E, 2));
    const again = sim.step();
    expect(ofType(again.events, 'movement.steer_started')).toHaveLength(1);
    expect(pos(sim, e).x).toBe(x + 0.5);
  });

  it('a null intent releases (steer_ended released) and stores the standing intent', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(steer(e, W, 1));
    sim.step();
    sim.enqueue(steer(e, null, 2));
    const r = sim.step();
    expect(r.commands[0]?.result).toEqual({ ok: true });
    expect(steerEvents([r]).map((x) => x.payload)).toEqual([
      { entity: e, seq: 1, reason: 'released', x: 49.5, z: 50, tick: 2 },
    ]);
    expect(stateOf(sim, e)).toEqual({
      seq: 2,
      angle: null,
      active: false,
      steps: 0,
      moved: false,
      speed: 0,
      tick: 2,
      ended: 'released',
    });
    expect(pos(sim, e).x).toBe(49.5);
    // releasing again while standing: ok, no event
    sim.enqueue(steer(e, null, 3));
    const again = sim.step();
    expect(again.commands[0]?.result).toEqual({ ok: true });
    expect(steerEvents([again])).toEqual([]);
  });

  it('an Immobile entity cannot steer; death while steering ends it with immobile next tick', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(steer(e, E, 1));
    sim.step();
    setImmobile(sim.world, e, true, 'vitals');
    const death = sim.step();
    expect(endReasons([death])).toEqual(['immobile']);
    expect(pos(sim, e).x).toBe(50.5);
    sim.enqueue(steer(e, E, 2));
    const refused = sim.step();
    expect(refused.commands[0]?.result).toEqual({ ok: false, reason: MOVEMENT_ERRORS.immobile });
    expect(stateOf(sim, e)).toMatchObject({ seq: 2, active: false, steps: 0, ended: 'immobile' });
    expect(steerEvents([refused])).toEqual([]);
    expect(pos(sim, e).x).toBe(50.5);
    // the refused seq's heartbeats stay no-ops; after "respawn" a new seq steers again
    setImmobile(sim.world, e, false, 'vitals');
    sim.enqueue(steer(e, E, 2));
    sim.step();
    expect(pos(sim, e).x).toBe(50.5);
    sim.enqueue(steer(e, E, 3));
    sim.step();
    expect(pos(sim, e).x).toBe(51);
  });

  it('an Immobile entity steering in the command tick: the old intent ends immobile, then refusal', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(steer(e, E, 1));
    sim.step();
    setImmobile(sim.world, e, true, 'vitals');
    sim.enqueue(steer(e, S, 2));
    const r = sim.step();
    expect(r.commands[0]?.result).toEqual({ ok: false, reason: MOVEMENT_ERRORS.immobile });
    expect(steerEvents([r]).map((x) => x.payload)).toEqual([
      { entity: e, seq: 1, reason: 'immobile', x: 50.5, z: 50, tick: 2 },
    ]);
  });
});

describe('movement.steer_reset (takeover, review fix correctness-1)', () => {
  const reset = (actor: EntityId | null, payload: unknown = {}): Command => ({
    type: MOVEMENT_COMMANDS.steerReset,
    actor,
    payload,
  });

  it('after a reset, the stored ended seq starts a new intent instead of being a heartbeat', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(steer(e, E, 1));
    sim.step();
    sim.enqueue(steer(e, null, 2)); // old page released with seq 2
    sim.step();
    expect(stateOf(sim, e)).toMatchObject({ seq: 2, active: false, ended: 'released' });
    // Without a reset, seq 2 from a new page is a heartbeat of the ended intent: nothing moves.
    const control = newSim();
    const c = place(control, 50, 50);
    control.enqueue(steer(c, E, 1));
    control.step();
    control.enqueue(steer(c, null, 2));
    control.step();
    control.enqueue(steer(c, S, 2));
    control.step();
    expect(pos(control, c).z).toBe(50);
    // With the room's reset on takeover, the same seq starts the new page's intent.
    sim.enqueue(reset(e));
    const r = sim.step();
    expect(r.commands[0]?.result).toEqual({ ok: true });
    expect(steerEvents([r])).toEqual([]); // nothing was active
    expect(stateOf(sim, e)).toBeNull();
    sim.enqueue(steer(e, S, 2));
    const moved = sim.step();
    expect(ofType(moved.events, 'movement.steer_started')).toHaveLength(1);
    expect(pos(sim, e).z).toBe(50.5);
    expect(stateOf(sim, e)).toMatchObject({ seq: 2, angle: S, active: true });
  });

  it('ends an active intent with superseded and stops the old direction', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(steer(e, E, 3));
    sim.step();
    sim.enqueue(reset(e));
    const r = sim.step();
    expect(endReasons([r])).toEqual(['superseded']);
    expect(pos(sim, e).x).toBe(50.5); // no step after the reset
    expect(stateOf(sim, e)).toBeNull();
    expect(isMoving(sim.world, e)).toBe(false);
    // The new page's colliding seq 3 now steers its own direction.
    sim.enqueue(steer(e, S, 3));
    sim.step();
    expect(pos(sim, e)).toMatchObject({ x: 50.5, z: 50.5 });
  });

  it('is idempotent and checks actor before payload', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(reset(e));
    sim.enqueue(reset(null));
    sim.enqueue(reset(e, { extra: 1 }));
    const r = sim.step();
    expect(r.commands.map((c) => c.result)).toEqual([
      { ok: true },
      { ok: false, reason: MOVEMENT_ERRORS.invalid_actor },
      { ok: false, reason: MOVEMENT_ERRORS.invalid_payload },
    ]);
  });
});

describe('movement.steer: interplay with paths', () => {
  it('a new intent stops a running path (stopped: steered) and walks from there', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(moveTo(e, 60, 50, 1));
    sim.step();
    expect(pos(sim, e).x).toBeCloseTo(50.5, 9);
    sim.enqueue(steer(e, S, 2));
    const r = sim.step();
    expect(
      r.events
        .filter((x) => x.type.startsWith('movement.'))
        .map((x) => [x.type, 'reason' in x.payload ? x.payload.reason : undefined]),
    ).toEqual([
      ['movement.stopped', 'steered'],
      ['movement.steer_started', undefined],
      ['movement.steer_intent', undefined],
    ]);
    expect(sim.world.has(e, MovePath)).toBe(false);
    expect(pos(sim, e)).toMatchObject({ x: 50.5, z: 50.5 });
  });

  it('move_to supersedes steering after storing its path', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(steer(e, E, 1));
    sim.step();
    sim.enqueue(moveTo(e, 50.5, 60, 2));
    const r = sim.step();
    expect(r.events.filter((x) => x.type.startsWith('movement.')).map((x) => x.type)).toEqual([
      'movement.steer_ended',
      'movement.started',
    ]);
    expect(ofType(r.events, 'movement.steer_ended')[0]?.payload.reason).toBe('superseded');
    expect(stateOf(sim, e)).toMatchObject({ seq: 1, active: false, ended: 'superseded' });
    expect(sim.world.require(e, MovePath).seq).toBe(2);
    expect(pos(sim, e).z).toBeCloseTo(50.5, 9); // walked the path this tick, not steered
    expect(pos(sim, e).x).toBe(50.5);
  });

  it('a trivial move_to (already there) and a refused move_to: superseded vs. untouched', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(steer(e, E, 1));
    sim.step();
    sim.enqueue(moveTo(e, 500, 50, 2)); // out_of_bounds: steering continues
    const refused = sim.step();
    expect(refused.commands[0]?.result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.out_of_bounds,
    });
    expect(stateOf(sim, e)).toMatchObject({ active: true, steps: 2 });
    sim.enqueue(moveTo(e, 51, 50, 3)); // where it stands now
    const trivial = sim.step();
    expect(trivial.commands[0]?.result).toEqual({ ok: true });
    expect(endReasons([trivial])).toEqual(['superseded']);
    expect(pos(sim, e).x).toBe(51);
  });

  it('stop supersedes steering before stop_requested', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(steer(e, E, 1));
    sim.step();
    sim.enqueue(stop(e));
    const r = sim.step();
    expect(r.events.filter((x) => x.type.startsWith('movement.')).map((x) => x.type)).toEqual([
      'movement.steer_ended',
      'movement.stop_requested',
    ]);
    expect(stateOf(sim, e)?.ended).toBe('superseded');
    expect(pos(sim, e).x).toBe(50.5);
  });

  it('a game system path (planMove by combat) supersedes steering', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(steer(e, E, 1));
    sim.step();
    expect(planMove(contextOf(sim), e, { x: 50, z: 60 }, { by: 'combat' })).toEqual({ ok: true });
    expect(stateOf(sim, e)).toMatchObject({ active: false, ended: 'superseded' });
    const next = sim.step();
    expect(endReasons([next])).toEqual(['superseded']);
  });

  it('defensive: a MovePath added behind the module ends steering with superseded', () => {
    const sim = newSim();
    const e = place(sim, 50, 50);
    sim.enqueue(steer(e, E, 1));
    sim.step();
    sim.world.add(e, MovePath, { waypoints: [{ x: 50.5, z: 55 }], speed: 5, seq: 9 });
    const r = sim.step();
    expect(endReasons([r])).toEqual(['superseded']);
  });
});

describe('movement.steer: collision', () => {
  it('stops at a wall edge (never inside), reports moved=false and isMoving false there', () => {
    const sim = newSim();
    const e = place(sim, 3, 5, POST.id);
    const grid = navGridFor(sim.content, POST.id);
    for (let seq = 0; seq < 8; seq++) {
      sim.enqueue(steer(e, E, 1));
      sim.step();
      expect(isWalkable(grid, pos(sim, e).x, pos(sim, e).z)).toBe(true);
    }
    expect(pos(sim, e).x).toBe((10 * 512 - 1) / 1024);
    expect(stateOf(sim, e)).toMatchObject({ active: true, moved: false });
    expect(isMoving(sim.world, e)).toBe(false);
    expect(steerVelocityOf(sim.world, e)).toBeNull();
  });

  it('a path position just below a wall edge never rounds into the wall', () => {
    const sim = newSim();
    const e = place(sim, 4.99998, 5, POST.id); // round(4.99998 * 1024) = 5120 = the wall's first unit
    sim.enqueue(steer(e, S, 1));
    sim.step();
    const grid = navGridFor(sim.content, POST.id);
    expect(pos(sim, e).x).toBe(5119 / 1024);
    expect(isWalkable(grid, pos(sim, e).x, pos(sim, e).z)).toBe(true);
    expect(pos(sim, e).z).toBe(5.5);
  });

  it('slides north along the town west wall at x = 25.0 (synthetic replica)', () => {
    const sim = newSim();
    const e = place(sim, 60, 140, TOWN.id);
    const grid = navGridFor(sim.content, TOWN.id);
    let seq = 1;
    // west until x stops changing (35 m at 0.5 m per tick)
    let lastX = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 100 && pos(sim, e).x !== lastX; i++) {
      lastX = pos(sim, e).x;
      sim.enqueue(steer(e, W, seq));
      sim.step();
    }
    expect(pos(sim, e)).toMatchObject({ x: 25, z: 140 });
    expect(isMoving(sim.world, e)).toBe(false);
    // north-west for 4 s: x stays at the wall, z decreases by 362 units per step
    seq += 1;
    const reports: TickReport[] = [];
    for (let i = 0; i < 40; i++) {
      sim.enqueue(steer(e, NW, seq));
      reports.push(sim.step());
      const p = pos(sim, e);
      expect(p.x).toBe(25);
      expect(isWalkable(grid, p.x, p.z)).toBe(true);
      expectUnitExact(p);
      expect(isMoving(sim.world, e)).toBe(true);
    }
    expect(pos(sim, e).z).toBe(140 - (40 * 362) / 1024);
    expect(140 - pos(sim, e).z).toBeGreaterThan(3);
    // past the wall's north end (z < 110) the west component is free again
    for (let i = 0; i < 80; i++) {
      sim.enqueue(steer(e, NW, seq));
      sim.step();
    }
    expect(pos(sim, e).z).toBeLessThan(110);
    expect(pos(sim, e).x).toBeLessThan(25);
    // The new north-west intent only (no start/end: the entity kept steering).
    expect(steerEvents(reports).map((x) => x.type)).toEqual(['movement.steer_intent']);
  });

  it('two runs with the same seed and commands produce the same log and positions', () => {
    const run = () => {
      const sim = newSim();
      const e = place(sim, 60, 140, TOWN.id);
      const log: unknown[] = [];
      for (let i = 0; i < 120; i++) {
        const angle = (i * 7_919) % 65_536;
        sim.enqueue(steer(e, i % 17 === 16 ? null : angle, Math.floor(i / 5) + 1));
        const r = sim.step();
        log.push(r.events, pos(sim, e));
      }
      return log;
    };
    expect(run()).toEqual(run());
  });
});
