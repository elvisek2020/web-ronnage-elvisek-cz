/** P1: a bot minds a gully that runs and none that stands, and its prediction knows the water. */
import { encodeGroundRuns, encodeHeightField, type ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { hurtingGroundOf, hurtsAt, StepOff, wayOff } from './hazards';
import { isReachable, type BotGrid } from './nav';
import { gullyRunsAt, SeaClock, wadeStepIn, zoneSeaOf } from './sea';

const [SIDE, SAMPLES] = [40, 11];
/** 40 × 40 m of sea bottom 70 cm deep, a gully over x 15–25, shoals beside it, dry from x 32 on. */
const content = {
  zones: {
    'zone.test': {
      map: 'map.test',
      tide: {
        ...{ sea_m: [-1, -0.3], warning_s: 60, current_from_m: -0.8, gullies: [] },
        phases_s: { ebb: 750, rising: 150, flood: 360, falling: 228 },
        reach: { full_m: 14, none_m: 75 },
      },
    },
  },
  maps: {
    'map.test': {
      ground: { cols: 1, rows: 1, cell_size_m: SIDE, palette: ['sand'], runs: [1, 0] },
      height: encodeHeightField(Array(SAMPLES ** 2).fill(-0.7), { cols: SAMPLES, rows: SAMPLES }),
      tide: {
        ...{ cell_size_m: 1, cols: SIDE, rows: SIDE },
        runs: encodeGroundRuns(
          Array.from({ length: SIDE ** 2 }, (_, i) => {
            const x = i % SIDE;
            return x >= 15 && x < 25 ? 2 : x < 32 ? 1 : 0;
          }),
        ),
        rise: { cols: SAMPLES, rows: SAMPLES, runs: [SAMPLES ** 2, 100] },
      },
    },
  },
  balance: {
    tide: {
      ...{ wade_from_m: 0.2, step_mps: { 21: 6, 22: 7.2 } },
      ...{ carry_after_s: 4, ride_mps: 12, along_deg: 60 },
    },
  },
} as unknown as ContentBundle;
const grid: BotGrid = {
  ...{ zoneId: 'zone.test', cols: 80, rows: 80, cellSize: 0.5, width: SIDE, depth: SIDE },
  ...{ spawn: { x: 35, z: 20 }, reachable: new Uint8Array(6400).fill(1) },
};
/** Low and high water, the current home and out. */
const [EBB, FLOOD, FALLING] = [300_000, 1_080_000, 1_300_000];
const sea = zoneSeaOf(content, 'zone.test')!;

describe('the sea of a bot', () => {
  it('runs and slows by the content and the clock', () => {
    const runs = (ms: number) => [10, 20, 28, 35].map((x) => gullyRunsAt(sea, ms, x, 20));
    expect(runs(FLOOD)).toEqual([false, true, false, false]);
    expect(runs(FALLING)).toEqual(runs(FLOOD));
    expect(runs(EBB)).toEqual([false, false, false, false]);
    const step = (x: number, level: number, ms = FLOOD) =>
      wadeStepIn(sea, ms, { x, z: 20 }, level, 5);
    expect([step(10, 1), step(20, 21), step(35, 1), step(10, 23), step(10, 1, EBB)]).toEqual([
      ...[5, 6, null, null, null],
    ]);
    expect(zoneSeaOf({ ...content, balance: {} } as ContentBundle, 'zone.test')).toBeNull();
    expect(zoneSeaOf(content, 'zone.elsewhere')).toBeNull();
  });

  it('comes from the server, the last word counts', () => {
    const clock = new SeaClock();
    expect(clock.worldMs(5)).toBeNull();
    clock.hear(1_000_000, 500);
    clock.hear(2_000_000, 600);
    expect(clock.worldMs(700)).toBe(2_000_100);
  });
});

describe('a gully', () => {
  const ground = hurtingGroundOf(content, grid)!;

  it('is no goal at any hour, neither is its edge', () => {
    const fit = [14, 14.6, 15.2, 20, 24.8, 25.4, 26].map((x) => isReachable(ground.grid, x, 20));
    expect(fit).toEqual([true, false, false, false, false, false, true]);
    expect(isReachable(grid, 20, 20)).toBe(true);
    expect(ground.hurts.some((cell) => cell !== 0)).toBe(false);
  });

  it('nobody stops in it while it runs; whoever crosses goes on', () => {
    expect([hurtsAt(ground, 20, 20), hurtsAt(ground, 20, 20, FLOOD)]).toEqual([false, true]);
    const reflex = new StepOff(ground);
    const own = { x: 22, z: 20.2, moving: false };
    // The server has not said what time it is yet.
    expect(reflex.tick(0, own)).toBeNull();
    reflex.clock.hear(EBB, 0);
    expect(reflex.tick(0, own)).toBeNull();
    reflex.clock.hear(FLOOD, 0);
    expect(reflex.tick(0, { ...own, moving: true })).toBeNull();
    const way = reflex.tick(0, own);
    expect(way).toEqual(wayOff(ground, own));
    expect(way).toMatchObject({ x: 25.75 });
    expect(reflex.tick(200, own)).toBe('wait');
    expect(reflex.tick(5000, { ...own, x: 25.75 })).toBeNull();
  });
});
