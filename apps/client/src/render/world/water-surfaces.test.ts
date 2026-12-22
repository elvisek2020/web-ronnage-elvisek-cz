import { describe, expect, it } from 'vitest';
import { crossingScene, hillsScene } from '../scene-fixture';
import { FORD_SURFACE_Y, WATER_SURFACE_Y } from './ground-palette';
import { createTerrainHeights } from './terrain-heights';
import {
  WATER_DRIFT,
  buildFordArrays,
  buildWaterArrays,
  waterGeometryOf,
  waterMask,
} from './water-surfaces';

describe('water surfaces (M6.2 §10.5)', () => {
  it('covers water cells grown by one, never fords', () => {
    const heights = createTerrainHeights(crossingScene());
    const mask = waterMask(heights);
    // Row 0: grass water water water grass → all five masked (grown by one).
    expect([...mask.slice(0, 5)]).toEqual([1, 1, 1, 1, 1]);
    // Row 1: ford cells stay unmasked.
    expect(mask[5 + 2]).toBe(0);
  });

  it('the flat valley stream sits at the M4.3 surface and drifts south', () => {
    const heights = createTerrainHeights(hillsScene());
    const arrays = buildWaterArrays(heights);
    expect(arrays).not.toBeNull();
    let found = false;
    for (let v = 0; v < arrays!.positions.length / 3; v++) {
      const x = arrays!.positions[v * 3]!;
      const z = arrays!.positions[v * 3 + 2]!;
      if (x === 31 && z === 20) {
        found = true;
        expect(arrays!.positions[v * 3 + 1]).toBeCloseTo(WATER_SURFACE_Y, 5);
        expect(arrays!.flows[v * 3]).toBeCloseTo(0, 5);
        expect(arrays!.flows[v * 3 + 1]).toBeCloseTo(WATER_DRIFT, 5);
        expect(arrays!.depths[v]).toBeGreaterThan(0);
      }
    }
    expect(found).toBe(true);
  });

  it('the lake is level and its rim fades at the waterline', () => {
    const heights = createTerrainHeights(hillsScene());
    const arrays = buildWaterArrays(heights)!;
    const levels = new Set<number>();
    let negative = 0;
    for (let v = 0; v < arrays.positions.length / 3; v++) {
      const x = arrays.positions[v * 3]!;
      const z = arrays.positions[v * 3 + 2]!;
      if (x > 88 && x < 112 && z > 115 && z < 119)
        levels.add(Math.round(arrays.positions[v * 3 + 1]! * 1000));
      if (arrays.depths[v]! < 0) negative++;
    }
    expect(levels.size).toBe(1);
    expect(negative).toBeGreaterThan(0);
    const geometry = waterGeometryOf(arrays);
    expect(geometry.getAttribute('waterFlow').itemSize).toBe(3);
    geometry.dispose();
  });

  it('fords get a thin surface over the field', () => {
    const heights = createTerrainHeights(hillsScene());
    const ford = buildFordArrays(heights)!;
    expect(ford.positions.length / 3).toBe(3 * 3 * 4);
    expect(ford.positions[1]).toBeCloseTo(FORD_SURFACE_Y, 5);
  });
});
