/** P1 (docs/milestones/T1.md §4.4): a price for ground that another module says, alone and beside ground that hurts. */
import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../core';
import {
  contextOf,
  createTestClass,
  createTestContent,
  createTestMap,
  createTestSimulation,
  createTestZone,
  runTicks,
} from '../../testing';
import { findPlayerEntity, PRESENCE_COMMANDS } from '../presence';
import { GAME_MODULES } from '../registry';
import { navGridFor, Position } from '../spatial';
import { joinAvoided, type GroundPrice } from './ground-price';
import { MovePath, planMove, registerGroundPrice } from './index';
import { pathLength } from './pathfinding';

const ZONE = 'zone.field';
/** A strip of water across the way (x 30–34 m) that ends 9 m south of the straight line. */
const [X0, X1, END_Z] = [30, 34, 29];

function shoals(hurts = false) {
  // A crack that hurts, east of the water, down to the same place.
  const row = (z: number) =>
    hurts && z < END_Z ? `${'.'.repeat(80)}~~${'.'.repeat(38)}` : '.'.repeat(120);
  const map = createTestMap(
    'map.field',
    Array.from({ length: 80 }, (_, i) => row(i / 2)),
  );
  const base = createTestContent({
    maps: { [map.id]: map },
    zones: { [ZONE]: createTestZone({ id: ZONE, spawn: { x: 5, z: 20 }, map }) },
    classes: { 'class.t': createTestClass({ id: 'class.t', zoneId: ZONE }) },
  });
  const hazards = {
    ...{ interval_ms: 500, release_ms: 900, regen_pause_s: 3, grace_s: 30 },
    grounds: { ember: { hp_pct_per_s: 0.1, path_cost_m: 6 } },
  };
  const content = hurts ? { ...base, balance: { ...base.balance, hazards } } : base;
  const sim = createTestSimulation({ modules: GAME_MODULES, content });
  const position = { x: 25, z: 20, heading: 0 };
  const payload = { characterId: 'c1', name: 'Test', classId: 'class.t', zoneId: ZONE, position };
  sim.enqueue({ type: PRESENCE_COMMANDS.spawn, actor: null, payload });
  runTicks(sim, 1);
  const entity = findPlayerEntity(sim.world, 'c1') as EntityId;
  const { cols, rows } = navGridFor(content, ZONE);
  const cells = new Uint8Array(cols * rows);
  for (let r = 0; r < END_Z * 2; r++) cells.fill(1, r * cols + X0 * 2, r * cols + X1 * 2);
  const state = { extra: 0, asked: 0 };
  const price: GroundPrice = {
    cells,
    bounds: { c0: X0 * 2, r0: 0, c1: X1 * 2 - 1, r1: END_Z * 2 - 1 },
    extraMetres: () => {
      state.asked += 1;
      return [0, state.extra];
    },
  };
  registerGroundPrice(sim.world, (_ctx, zoneId) => (zoneId === ZONE ? price : null));
  const walk = (toX: number) => {
    sim.world.add(entity, Position, position);
    expect(planMove(contextOf(sim), entity, { x: toX, z: 20 })).toEqual({ ok: true });
    return [{ x: 25, z: 20 }, ...sim.world.require(entity, MovePath).waypoints];
  };
  return { state, walk };
}

describe('ground with a price', () => {
  it('costs nothing now: the way is the straight line of before', () => {
    const { walk } = shoals();
    expect(walk(40)).toEqual([
      { x: 25, z: 20 },
      { x: 40, z: 20 },
    ]);
  });

  it('the dearer it gets, the farther one goes round it; the price counts from one tick to the next', () => {
    const { state, walk } = shoals();
    // 4 m of water for 0.8 m more each are cheaper than 9 m to its end.
    state.extra = 0.8;
    expect(pathLength(walk(40))).toBeCloseTo(15, 0);
    state.extra = 4;
    const round = walk(40);
    expect(Math.max(...round.map(({ z }) => z))).toBeGreaterThanOrEqual(END_Z);
    state.extra = 0;
    expect(walk(40)).toHaveLength(2);
  });

  it('nobody asks when the search never comes near', () => {
    const { state, walk } = shoals();
    state.extra = 4;
    walk(26);
    // The window of a search is as wide as the longest path, so the strip lies in it: asked once, not for every cell.
    expect(state.asked).toBe(1);
  });

  it('beside ground that hurts both prices count', () => {
    const { state, walk } = shoals(true);
    const last = (to: number) => Math.max(...walk(to).map(({ z }) => z));
    // Only the crack is dear: through the water, round the crack (6 m more for one metre).
    expect(last(48)).toBeLessThan(21);
    state.extra = 5;
    expect(last(48)).toBeGreaterThanOrEqual(END_Z);
  });
});

it('joinAvoided puts the codes of the second behind those of the first, once per pair', () => {
  const first = { cells: Uint8Array.of(0, 1, 2, 0), extra: [0, 10, 0] };
  const second = { cells: Uint8Array.of(0, 1, 0, 2), extra: [0, 7, 8] };
  const both = joinAvoided(first, second);
  expect([...both.cells]).toEqual([0, 1, 2, 4]);
  expect(both.extra).toEqual([0, 10, 0, 7, 8]);
  expect(joinAvoided(first, { ...second, extra: [0, 1, 1] }).cells).toBe(both.cells);
});
