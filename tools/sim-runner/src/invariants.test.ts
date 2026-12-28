import {
  AoiObserver,
  GAME_MODULES,
  InZone,
  MoveHold,
  MovePath,
  Position,
  REST_HOLD,
  Run,
  Sitting,
  Steer,
  Dead,
  Health,
  type EntityId,
  type Simulation,
  type TickReport,
} from '@ronnage/sim';
import { createTestSimulation } from '@ronnage/sim/testing';
import { describe, expect, it } from 'vitest';
import type { Invariant } from './index';
import {
  createLocomotionInvariants,
  createMovementInvariants,
  createRestInvariants,
  sittingRegistered,
} from './invariants';
import { MAZE_ZONE, OPEN_ZONE, testContent } from './testing';

const REPORT: TickReport = { tick: 1, nowMs: 100, commands: [], events: [] };

/** A simulation that is never stepped: the tests set components directly. */
function setup(): { sim: Simulation; invariant: (id: string) => Invariant } {
  const content = testContent(true);
  const sim = createTestSimulation({ modules: GAME_MODULES, content });
  const invariants = createMovementInvariants(content);
  const invariant = (id: string): Invariant => {
    const found = invariants.find((i) => i.id === id);
    if (!found) throw new Error(`no invariant ${id}`);
    return found;
  };
  return { sim, invariant };
}

function place(sim: Simulation, x: number, z: number, zoneId = MAZE_ZONE.id): EntityId {
  const entity = sim.world.createEntity();
  sim.world.add(entity, Position, { x, z, heading: 0 });
  sim.world.add(entity, InZone, { zoneId });
  return entity;
}

describe('createMovementInvariants', () => {
  it('returns the M2 invariants and `route_state_valid` (M4.15) as fresh instances', () => {
    const content = testContent();
    const a = createMovementInvariants(content);
    expect(a.map((i) => i.id)).toEqual([
      'positions_walkable',
      'speed_bounded',
      'aoi_self_visible',
      'aoi_symmetric',
      'route_state_valid',
    ]);
    expect(createMovementInvariants(content)[1]).not.toBe(a[1]);
  });
});

describe('route_state_valid (M4.15)', () => {
  it('accepts a leg of a long walk and flags a foreign, broken or blocked one', () => {
    const { sim, invariant } = setup();
    const e = place(sim, 2, 2);
    const route = { goal: { x: 8.2, z: 8.2 }, nodes: [0, 1, 2], next: 1, remainingM: 12 };
    const path = { waypoints: [{ x: 3, z: 2 }], speed: 5, seq: 1 };
    const check = () => invariant('route_state_valid').check(sim, REPORT);
    sim.world.add(e, MovePath, path);
    expect(check()).toBeNull();
    sim.world.add(e, MovePath, { ...path, route });
    expect(check()).toBeNull();
    sim.world.add(e, MovePath, { ...path, by: 'combat', route });
    expect(check()).toContain('planned by combat');
    sim.world.add(e, MovePath, { ...path, route: { ...route, next: 3, remainingM: -1 } });
    expect(check()).toContain('route index 3 of 3');
    sim.world.add(e, MovePath, { ...path, route: { ...route, goal: { x: 5.2, z: 5 } } });
    expect(check()).toContain('blocked');
    sim.world.add(e, MovePath, { ...path, waypoints: [] });
    expect(check()).toContain('0 waypoints');
  });
});

describe('positions_walkable', () => {
  it('accepts walkable positions in mapped and open zones', () => {
    const { sim, invariant } = setup();
    place(sim, 2, 2);
    place(sim, 8.2, 8.2); // walkable even if unreachable
    place(sim, 199, 1, OPEN_ZONE.id);
    expect(invariant('positions_walkable').check(sim, REPORT)).toBeNull();
  });

  it('reports blocked cells and points outside the zone', () => {
    const { sim, invariant } = setup();
    const wall = place(sim, 5.2, 5);
    const outside = place(sim, 201, 5, OPEN_ZONE.id);
    const message = invariant('positions_walkable').check(sim, REPORT);
    expect(message).toContain(`#${wall} at (5.200, 5.000) in ${MAZE_ZONE.id}`);
    expect(message).toContain(`#${outside} at (201.000, 5.000)`);
  });

  it('ignores entities without InZone', () => {
    const { sim, invariant } = setup();
    const entity = sim.world.createEntity();
    sim.world.add(entity, Position, { x: -5, z: -5, heading: 0 });
    expect(invariant('positions_walkable').check(sim, REPORT)).toBeNull();
  });
});

describe('speed_bounded', () => {
  // 5 m/s at 100 ms ticks => 0.5 m per tick.
  it('allows up to speed * dt per tick and skips new entities', () => {
    const { sim, invariant } = setup();
    const check = invariant('speed_bounded');
    const entity = place(sim, 2, 2);
    expect(check.check(sim, REPORT)).toBeNull();
    sim.world.add(entity, Position, { x: 2.3, z: 2.4, heading: 0 }); // exactly 0.5 m
    expect(check.check(sim, REPORT)).toBeNull();
    place(sim, 9, 9); // first sighting
    expect(check.check(sim, REPORT)).toBeNull();
  });

  it('reports a jump', () => {
    const { sim, invariant } = setup();
    const check = invariant('speed_bounded');
    const entity = place(sim, 2, 2);
    check.check(sim, REPORT);
    sim.world.add(entity, Position, { x: 2.6, z: 2, heading: 0 });
    expect(check.check(sim, REPORT)).toBe(`too fast: #${entity} moved 0.600 m > 0.500 m`);
  });

  it('uses a faster MovePath speed of the previous tick', () => {
    const { sim, invariant } = setup();
    const check = invariant('speed_bounded');
    const entity = place(sim, 2, 2);
    sim.world.add(entity, MovePath, { waypoints: [{ x: 9, z: 2 }], speed: 8, seq: 0 });
    check.check(sim, REPORT);
    sim.world.add(entity, Position, { x: 2.8, z: 2, heading: 0 });
    expect(check.check(sim, REPORT)).toBeNull();
  });

  it('M4.5: uses a movement.retimed speed of this tick (re-timed up, then arrived)', () => {
    const { sim, invariant } = setup();
    const check = invariant('speed_bounded');
    const entity = place(sim, 2, 2);
    check.check(sim, REPORT);
    sim.world.add(entity, Position, { x: 2.7, z: 2, heading: 0 }); // 0.7 m, path already gone
    const retimed: TickReport = {
      ...REPORT,
      events: [
        {
          type: 'movement.retimed',
          payload: { entity, seq: 1, points: [{ x: 2, z: 2 }], speed: 7, tick: 1 },
        },
      ],
    };
    expect(check.check(sim, retimed)).toBeNull();
    sim.world.add(entity, Position, { x: 3.4, z: 2, heading: 0 });
    expect(check.check(sim, REPORT)).toBe(`too fast: #${entity} moved 0.700 m > 0.500 m`);
  });
  it('uses the start speed of a path planned in this tick (run started, then locked by a hit)', () => {
    const { sim, invariant } = setup();
    const check = invariant('speed_bounded');
    const entity = place(sim, 2, 2);
    check.check(sim, REPORT);
    // Ran 0.9 m (9 m/s) in movement.advance, then a hit re-timed the path down to 5 m/s.
    sim.world.add(entity, Position, { x: 2.9, z: 2, heading: 0 });
    sim.world.add(entity, MovePath, { waypoints: [{ x: 9, z: 2 }], speed: 5, seq: 1 });
    const points = [
      { x: 2, z: 2 },
      { x: 9, z: 2 },
    ];
    const started: TickReport = {
      ...REPORT,
      events: [
        {
          type: 'movement.started',
          payload: { entity, seq: 1, points, speed: 9, tick: 1, searchNodes: 3 },
        },
        { type: 'movement.retimed', payload: { entity, seq: 1, points, speed: 5, tick: 1 } },
      ],
    };
    expect(check.check(sim, started)).toBeNull();
    sim.world.add(entity, Position, { x: 3.8, z: 2, heading: 0 });
    expect(check.check(sim, REPORT)).toBe(`too fast: #${entity} moved 0.900 m > 0.500 m`);
  });
});

describe('aoi invariants', () => {
  it('hold for consistent observers and report missing self / asymmetry', () => {
    const { sim, invariant } = setup();
    const a = place(sim, 2, 2);
    const b = place(sim, 3, 2);
    const c = place(sim, 4, 2);
    sim.world.add(a, AoiObserver, { visible: [a, b] });
    sim.world.add(b, AoiObserver, { visible: [a, b] });
    sim.world.add(c, AoiObserver, { visible: [c] });
    expect(invariant('aoi_self_visible').check(sim, REPORT)).toBeNull();
    expect(invariant('aoi_symmetric').check(sim, REPORT)).toBeNull();

    sim.world.add(c, AoiObserver, { visible: [a] });
    expect(invariant('aoi_self_visible').check(sim, REPORT)).toBe(
      `observers not seeing themselves: #${c}`,
    );
    expect(invariant('aoi_symmetric').check(sim, REPORT)).toBe(
      `asymmetric visibility: #${c} sees #${a} but not vice versa`,
    );
  });
});

describe('run_lockout (M4.5)', () => {
  const lockout = (): { sim: Simulation; check: () => string | null } => {
    const content = testContent(true);
    const sim = createTestSimulation({ modules: GAME_MODULES, content });
    const [invariant] = createLocomotionInvariants(content);
    if (!invariant) throw new Error('run_lockout expected');
    return { sim, check: () => invariant.check(sim, REPORT) };
  };
  const runner = (sim: Simulation, lockedUntilMs: number, speed: number, fixed = false) => {
    const e = place(sim, 2, 2);
    sim.world.add(e, Run, { intent: true, lockedUntilMs, active: lockedUntilMs === 0 });
    sim.world.add(e, MovePath, {
      waypoints: [{ x: 3, z: 2 }],
      speed,
      seq: 1,
      ...(fixed ? { fixedSpeed: true } : {}),
    });
    return e;
  };

  it('is the only M4.5 invariant, a fresh instance per call', () => {
    const content = testContent();
    const [a] = createLocomotionInvariants(content);
    expect(createLocomotionInvariants(content).map((i) => i.id)).toEqual(['run_lockout']);
    expect(createLocomotionInvariants(content)[0]).not.toBe(a);
  });

  it('accepts unlocked runners, locked walkers and locked fixed-speed paths', () => {
    const { sim, check } = lockout();
    runner(sim, 0, 7);
    runner(sim, 4000, 5);
    runner(sim, 4000, 7, true);
    // a lockout that already expired (not swept yet) no longer counts as locked
    runner(sim, sim.clock.nowMs, 7);
    expect(check()).toBeNull();
  });

  it('flags a locked entity walking faster than player_speed_mps', () => {
    const { sim, check } = lockout();
    const e = runner(sim, 4000, 7);
    expect(check()).toBe(`running while locked: #${e} at 7.000 m/s > 5.000 m/s`);
  });
});

describe('sit_consistent (M4.8, M4.9 hold)', () => {
  const rest = (): { sim: Simulation; check: () => string | null } => {
    const content = testContent(true);
    const sim = createTestSimulation({ modules: GAME_MODULES, content });
    const [invariant] = createRestInvariants();
    if (!invariant) throw new Error('sit_consistent expected');
    return { sim, check: () => invariant.check(sim, REPORT) };
  };
  const steer = (active: boolean): Steer => ({
    seq: 1,
    angle: active ? 0 : null,
    active,
    heardAtMs: 0,
    steps: 0,
    moved: false,
    speed: 5,
    tick: -1,
  });

  it('is the only M4.8 invariant, a fresh instance per call', () => {
    const [a] = createRestInvariants();
    expect(createRestInvariants().map((i) => i.id)).toEqual(['sit_consistent']);
    expect(createRestInvariants()[0]).not.toBe(a);
  });

  /** Seats `entity` the way `rest` does (M4.9: `Sitting` + the `rest` hold). */
  const seat = (sim: Simulation, entity: EntityId, holders: string[] = [REST_HOLD]): void => {
    sim.world.add(entity, Sitting, { sinceMs: 0 });
    sim.world.add(entity, MoveHold, { by: holders });
  };

  it('accepts seated entities that stand still, alive and without active steering', () => {
    const { sim, check } = rest();
    const a = place(sim, 2, 2);
    seat(sim, a);
    const b = place(sim, 3, 2);
    seat(sim, b, ['emote', REST_HOLD]);
    sim.world.add(b, Steer, steer(false));
    // A hold by another module without sitting is fine.
    const d = place(sim, 5, 2);
    sim.world.add(d, MoveHold, { by: ['emote'] });
    // A walking or dead entity that does not sit is fine.
    const c = place(sim, 4, 2);
    sim.world.add(c, MovePath, { waypoints: [{ x: 5, z: 2 }], speed: 5, seq: 1 });
    expect(check()).toBeNull();
  });

  it('flags a seated entity that is dead, walks a path or steers', () => {
    const { sim, check } = rest();
    const dead = place(sim, 2, 2);
    seat(sim, dead);
    sim.world.add(dead, Health, { hp: 0, maxHp: 10 });
    sim.world.add(dead, Dead, { atMs: 0, killer: null });
    const walker = place(sim, 3, 2);
    seat(sim, walker);
    sim.world.add(walker, MovePath, { waypoints: [{ x: 5, z: 2 }], speed: 5, seq: 1 });
    const steerer = place(sim, 4, 2);
    seat(sim, steerer);
    sim.world.add(steerer, Steer, steer(true));
    expect(check()).toBe(
      `inconsistent sitting: #${dead} seated while Dead; #${walker} seated with a MovePath; ` +
        `#${steerer} seated while steering`,
    );
  });

  it('M4.9: flags a seated entity without the rest hold and an orphan rest hold', () => {
    const { sim, check } = rest();
    const loose = place(sim, 2, 2);
    sim.world.add(loose, Sitting, { sinceMs: 0 });
    const other = place(sim, 3, 2);
    seat(sim, other, ['emote']);
    const orphan = place(sim, 4, 2);
    sim.world.add(orphan, MoveHold, { by: [REST_HOLD] });
    expect(check()).toBe(
      `inconsistent sitting: #${loose} seated without the rest hold; ` +
        `#${other} seated without the rest hold; #${orphan} rest hold while standing`,
    );
  });

  it('is skipped when the rest module is not registered', () => {
    const content = testContent(true);
    const sim = createTestSimulation({
      // M6.2: `travel` depends on `rest`, M6: `npc` (with `shop`, `quests`, `chest`) on `travel`, R2.4: `encounters`,
      // R3: `answers`, P1: `tide`, V3: `buckles`, D2: `companions` too.
      modules: GAME_MODULES.filter(
        (m) =>
          ![
            ...[
              'rest',
              'travel',
              'encounters',
              'npc',
              'shop',
              'quests',
              'answers',
              'companions',
              'chest',
              'tide',
              'buckles',
            ],
          ].includes(m.id),
      ),
      content,
    });
    expect(sittingRegistered(sim.world)).toBe(false);
    const [invariant] = createRestInvariants();
    expect(invariant?.check(sim, REPORT)).toBeNull();
  });
});
