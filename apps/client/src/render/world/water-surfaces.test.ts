import { describe, expect, it } from 'vitest';
import { crossingScene, hillsScene } from '../scene-fixture';
import { fordSlabs } from './ford-slabs';
import { WATER_SURFACE_Y } from './ground-palette';
import { createTerrainHeights } from './terrain-heights';
import { WATER_DRIFT, buildWaterArrays, waterGeometryOf, waterMask } from './water-surfaces';

describe('water surfaces (M6.2 §10.5)', () => {
  it('covers water and ford cells grown by one', () => {
    const heights = createTerrainHeights(crossingScene());
    const mask = waterMask(heights);
    // Row 0: grass water water water grass → all five masked (grown by one).
    expect([...mask.slice(0, 5)]).toEqual([1, 1, 1, 1, 1]);
    // M4.17: the ford of row 1 lies under the same surface.
    expect(mask[5 + 2]).toBe(1);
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

  it('a ford has the level of the stream, a bed below it and stones to stand on', () => {
    const heights = createTerrainHeights(hillsScene());
    for (let z = 40.5; z < 43; z++) {
      for (let x = 30.5; x < 33; x++) {
        expect(heights.waterLevelAt(x, z)).toBeCloseTo(WATER_SURFACE_Y, 3);
        expect(heights.surfaceAt(x, z)).toBeCloseTo(WATER_SURFACE_Y + 0.1, 3);
      }
    }
    expect(heights.groundAt(31.5, 41.5)).toBeLessThan(WATER_SURFACE_Y - 0.2);
    const slabs = fordSlabs(heights);
    expect(slabs.length).toBeGreaterThan(1);
    expect(fordSlabs(heights)).toEqual(slabs);
    for (const slab of slabs) {
      expect(heights.groundTypeAt(slab.x, slab.z)).toBe('ford');
      const over = slab.top - heights.waterLevelAt(slab.x, slab.z);
      expect(over).toBeGreaterThanOrEqual(0.05 - 1e-6);
      expect(over).toBeLessThanOrEqual(0.09 + 1e-6);
    }
  });
});
