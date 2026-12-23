import { describe, expect, it } from 'vitest';
import { crossingScene, hillsHeight, hillsScene, tinyScene } from '../scene-fixture';
import { decodeGround, surfaceHeightAt, terrainHeights } from '../terrain';
import { WATER_SURFACE_Y } from './ground-palette';
import { biomeAt, cosmeticHeights, createTerrainHeights, decodeBiome } from './terrain-heights';

describe('terrain height model (M6.2 §3.3)', () => {
  it('cosmetic heights equal the M4.3 vertex heights', () => {
    for (const scene of [tinyScene(), crossingScene(), hillsScene()]) {
      const ground = decodeGround(scene);
      expect([...cosmeticHeights(ground)]).toEqual([...terrainHeights(ground)]);
    }
  });

  it('a map without a height field keeps the M4.3 surface heights (banks and fords aside)', () => {
    const scene = crossingScene();
    const ground = decodeGround(scene);
    const old = terrainHeights(ground);
    const heights = createTerrainHeights(scene);
    expect(heights.field).toBeNull();
    for (const [x, z] of [
      [0, 0],
      [2.5, 0.5],
      [0, 3.4],
    ] as const) {
      expect(heights.surfaceAt(x, z)).toBeCloseTo(surfaceHeightAt(ground, old, x, z), 6);
    }
  });

  it('adds the relief of the height field to the cosmetic noise', () => {
    const heights = createTerrainHeights(hillsScene());
    expect(heights.field).not.toBeNull();
    // Dirt road (flat cosmetic) on the hillside: exactly the field.
    expect(Math.abs(heights.groundAt(90.5, 71) - hillsHeight(90.5, 71))).toBeLessThan(0.2);
    expect(heights.fieldAt(104, 64)).toBeGreaterThan(20);
    // West half stays at 0 + cosmetic grain.
    expect(Math.abs(heights.groundAt(10.5, 50.5))).toBeLessThanOrEqual(0.16);
  });

  it('gives water a level just under its lowest bank', () => {
    const heights = createTerrainHeights(hillsScene());
    // Stream in the flat half: the M4.3 surface.
    expect(heights.waterLevelAt(31.5, 20.5)).toBeCloseTo(WATER_SURFACE_Y, 5);
    expect(heights.surfaceAt(31.5, 20.5)).toBeCloseTo(WATER_SURFACE_Y, 5);
    // M4.17: a ford has the level of its stream, dry land has none.
    expect(heights.waterLevelAt(31.5, 41.5)).toBeCloseTo(WATER_SURFACE_Y, 5);
    expect(Number.isNaN(heights.waterLevelAt(10, 10))).toBe(true);
    // The lake pool on the slope is level, at its lowest (west) bank.
    const level = heights.waterLevelAt(100, 117);
    expect(heights.waterLevelAt(85, 117)).toBeCloseTo(level, 5);
    expect(heights.waterLevelAt(115, 117)).toBeCloseTo(level, 5);
    expect(level).toBeLessThan(heights.groundAt(79, 117));
    expect(level).toBeGreaterThan(heights.groundAt(81, 117));
  });

  it('decodes the biome grid', () => {
    const scene = hillsScene();
    const biome = decodeBiome(scene);
    expect(biomeAt(biome, 10, 10)).toBe('valley');
    expect(biomeAt(biome, 100, 10)).toBe('dusk_forest');
    expect(biomeAt(biome, 100, 120)).toBe('lake');
    expect(biomeAt(biome, -5, 10)).toBe('valley');
    expect(biomeAt(null, 100, 10)).toBe('valley');
  });

  it('normals tilt away from the hill top', () => {
    const heights = createTerrainHeights(hillsScene());
    const n = { x: 0, y: 0, z: 0 };
    heights.normalAt(90, 64, n);
    expect(n.y).toBeGreaterThan(0.7);
    expect(n.x).toBeLessThan(-0.1);
    heights.normalAt(10.5, 50.5, n);
    expect(n.y).toBeGreaterThan(0.95);
  });

  it('never returns a non-finite height', () => {
    const heights = createTerrainHeights(hillsScene());
    expect(heights.surfaceAt(Number.NaN, 3)).toBe(0);
    expect(Number.isFinite(heights.surfaceAt(-50, 500))).toBe(true);
  });
});
