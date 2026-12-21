import {
  AoiObserver,
  GAME_MODULES,
  InZone,
  MovePath,
  Position,
  type EntityId,
  type Simulation,
  type TickReport,
} from '@ronnage/sim';
import { createTestSimulation } from '@ronnage/sim/testing';
import { describe, expect, it } from 'vitest';
import type { Invariant } from './index';
import { createMovementInvariants } from './invariants';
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
  it('returns the four M2 invariants as fresh instances', () => {
    const content = testContent();
    const a = createMovementInvariants(content);
    expect(a.map((i) => i.id)).toEqual([
      'positions_walkable',
      'speed_bounded',
      'aoi_self_visible',
      'aoi_symmetric',
    ]);
    expect(createMovementInvariants(content)[1]).not.toBe(a[1]);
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
