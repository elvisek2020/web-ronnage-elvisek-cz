import type { ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { hurtingGroundOf, hurtsAt, StepOff, wayOff } from './hazards';
import { isReachable, type BotGrid } from './nav';

/** 10 × 10 m, a crack over x 4–6 m; column 0–0.5 m is a wall. */
const grid: BotGrid = {
  zoneId: 'zone.test',
  cols: 20,
  rows: 20,
  cellSize: 0.5,
  width: 10,
  depth: 10,
  spawn: { x: 1, z: 1 },
  reachable: Uint8Array.from({ length: 400 }, (_, i) => (i % 20 === 0 ? 0 : 1)),
};
const content = (grounds: Record<string, unknown> | undefined) =>
  ({
    zones: { 'zone.test': { map: 'map.test' } },
    maps: {
      'map.test': {
        ground: {
          cols: 10,
          rows: 10,
          cell_size_m: 1,
          palette: ['grass', 'ember'],
          runs: Array.from({ length: 10 }, () => [4, 0, 2, 1, 4, 0]).flat(),
        },
      },
    },
    balance: { hazards: grounds && { grounds } },
  }) as unknown as ContentBundle;
const ground = hurtingGroundOf(content({ ember: {} }), grid)!;

describe('ground that hurts', () => {
  it('is known from the map and the rules', () => {
    expect(hurtingGroundOf(content(undefined), grid)).toBeNull();
    expect(hurtingGroundOf(content({}), grid)).toBeNull();
    expect([3.9, 4.1, 5.9, 6.1].map((x) => hurtsAt(ground, x, 5))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect(hurtsAt(ground, -1, 5)).toBe(false);
  });

  it('is no destination, neither is its edge; the grid of the zone stays as it was', () => {
    expect([3.4, 3.6, 5, 6.4, 6.6].map((x) => isReachable(ground.grid, x, 5))).toEqual([
      true,
      false,
      false,
      false,
      true,
    ]);
    expect(isReachable(ground.grid, 0.2, 5)).toBe(false);
    expect(isReachable(grid, 5, 5)).toBe(true);
  });

  it('is left on the shorter side', () => {
    expect(wayOff(ground, { x: 4.4, z: 5.2 })).toEqual({ x: 3.25, z: 5.25 });
    expect(wayOff(ground, { x: 5.6, z: 5.2 })).toEqual({ x: 6.75, z: 5.25 });
    expect(wayOff(ground, { x: 3.2, z: 5.2 })).toEqual({ x: 3.25, z: 5.25 });
    const lava = { ...ground, grid: { ...ground.grid, reachable: new Uint8Array(400) } };
    expect(wayOff(lava, { x: 5, z: 5 })).toBeNull();
  });
});

describe('StepOff', () => {
  const on = { x: 4.4, z: 5.2, moving: false };
  const edge = { x: 3.98, z: 5.2, moving: false };

  it('leaves at once, waits for the few steps and asks again when it still stands there', () => {
    const reflex = new StepOff(ground);
    expect(reflex.tick(1000, on)).toEqual({ x: 3.25, z: 5.25 });
    expect(reflex.tick(1250, on)).toBe('wait');
    expect(reflex.tick(1800, on)).toBe('wait');
    expect(reflex.tick(2000, on)).toEqual({ x: 3.25, z: 5.25 });
    expect(reflex.tick(3000, { x: 3.25, z: 5.25, moving: false })).toBeNull();
  });

  it('lets a walk over a crack go on', () => {
    const reflex = new StepOff(ground);
    reflex.onState('ember');
    expect(reflex.tick(0, { ...on, moving: true })).toBeNull();
  });

  it('beside a crack it moves only while it burns', () => {
    const reflex = new StepOff(ground);
    expect(reflex.tick(0, edge)).toBeNull();
    reflex.onState('ember');
    expect(reflex.tick(0, edge)).toEqual({ x: 3.25, z: 5.25 });
    reflex.onState(null);
    expect(reflex.tick(5000, edge)).toBeNull();
  });

  it('does nothing where nothing hurts', () => {
    const reflex = new StepOff();
    reflex.onState('ember');
    expect(reflex.tick(0, on)).toBeNull();
  });
});
