import { describe, expect, it } from 'vitest';
import type { ZoneLamps } from '@ronnage/content-schema';
import { flameOf, lampPointsOf } from '../../render/lamps/layer';
import { lampAt } from './feature';
import { LampStore } from './public';

const PAIR = {
  ...{ id: 'pair', name_key: 'lamp.pair.name', use_s: 2, use_radius_m: 3, burn_s: 60 },
  points: [
    { x: 0, z: 0 },
    { x: 4, z: 0 },
  ],
} as unknown as ZoneLamps;
const points = lampPointsOf([PAIR]);

describe('lamps anybody may light (P3)', () => {
  it('every lamp of every group has an index of its own', () => {
    const all = lampPointsOf([PAIR, { ...PAIR, id: 'other' }]);
    expect(all.map(({ group, index, point }) => [group.id, point, index])).toEqual([
      ['pair', 0, 0],
      ['pair', 1, 1],
      ['other', 0, 2],
      ['other', 1, 3],
    ]);
  });

  it('counts down by itself what the last message said', () => {
    const store = new LampStore();
    store.set({ groups: [{ id: 'pair', lit: [{ point: 1, leftMs: 5000 }] }] }, 1000);
    expect([store.burns('pair', 0, 1000), store.burns('pair', 1, 1000)]).toEqual([false, true]);
    expect(store.leftMs('pair', 1, 4000)).toBe(2000);
    expect(store.burns('pair', 1, 6000)).toBe(false);
    store.set({ groups: [{ id: 'pair', lit: [] }] }, 2000);
    expect(store.leftMs('pair', 1, 2000)).toBe(0);
  });

  it('between two lamps the one with the least time left is lit, a fresh one never', () => {
    const at = (x: number, left: readonly number[]) =>
      lampAt(points, { x, z: 0 }, ({ point }) => left[point]!)?.point ?? null;
    expect(at(1.5, [0, 0])).toBe(0);
    expect(at(1.5, [20_000, 0])).toBe(1);
    expect(at(1.5, [20_000, 10_000])).toBe(1);
    expect(at(1.5, [50_000, 40_000])).toBeNull();
    expect(at(-2, [50_000, 0])).toBeNull();
    expect(at(-4, [0, 0])).toBeNull();
  });

  it('the flame tells the time left and never looks dark while it burns', () => {
    expect(flameOf(0, 60)).toBe(0);
    expect(flameOf(1, 60)).toBeGreaterThan(0.2);
    expect(flameOf(30_000, 60)).toBeLessThan(flameOf(60_000, 60));
    expect(flameOf(60_000, 60)).toBe(1);
  });
});
