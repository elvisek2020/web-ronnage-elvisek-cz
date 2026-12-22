import { describe, expect, it } from 'vitest';
import {
  funnelStepsOfLevelUp,
  heatCellOf,
  hourBucketOf,
  levelBandOf,
  levelBands,
} from '../src/telemetry/levels';

/** P1.2 (docs/milestones/P1.2.md §5.3): pure telemetry helpers. */
describe('level bands', () => {
  it.each([
    [1, '2-5'],
    [2, '2-5'],
    [5, '2-5'],
    [6, '6-10'],
    [10, '6-10'],
    [11, '11-15'],
    [15, '11-15'],
    [16, '16-20'],
    [20, '16-20'],
    [25, '16-20'],
  ])('level %i with max 20 → %s', (level, band) => {
    expect(levelBandOf(level, 20)).toBe(band);
  });

  it('clamps the last band to the max level', () => {
    expect(levelBands(20)).toEqual(['2-5', '6-10', '11-15', '16-20']);
    expect(levelBands(12)).toEqual(['2-5', '6-10', '11-12']);
    expect(levelBandOf(12, 12)).toBe('11-12');
    expect(levelBandOf(14, 12)).toBe('11-12');
    expect(levelBands(10)).toEqual(['2-5', '6-10']);
    expect(levelBands(3)).toEqual(['2-3']);
    expect(levelBandOf(Number.NaN, 20)).toBe('2-5');
  });

  it('every band returned by levelBandOf is in levelBands', () => {
    for (const max of [3, 6, 10, 12, 20]) {
      const bands = levelBands(max);
      for (let level = 0; level <= max + 2; level++)
        expect(bands).toContain(levelBandOf(level, max));
    }
  });
});

describe('funnel steps of a level-up', () => {
  it.each([
    [1, 2, ['level_2']],
    [1, 5, ['level_2', 'level_5']],
    [4, 6, ['level_5']],
    [5, 6, []],
    [2, 4, []],
  ])('%i → %i: %j', (from, to, steps) => {
    expect(funnelStepsOfLevelUp(from, to)).toEqual(steps);
  });
});

describe('heat cells and hour buckets', () => {
  it.each([
    [0, 0, 0, 0],
    [7.99, 7.99, 0, 0],
    [8, 16, 1, 2],
    [-3, 1023.9, 0, 127],
    [Number.NaN, Number.POSITIVE_INFINITY, 0, 0],
  ])('(%d, %d) → cell (%i, %i)', (x, z, cellX, cellZ) => {
    expect(heatCellOf(x, z)).toEqual({ cellX, cellZ });
  });

  it('floors to the start of the UTC hour', () => {
    const ms = Date.UTC(2026, 11, 21, 22, 47, 13, 250);
    expect(hourBucketOf(ms).toISOString()).toBe('2026-12-21T22:00:00.000Z');
    expect(hourBucketOf(Date.UTC(2026, 11, 21, 23)).toISOString()).toBe('2026-12-21T23:00:00.000Z');
  });
});
