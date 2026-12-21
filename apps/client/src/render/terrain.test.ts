import { describe, expect, it } from 'vitest';
import { tinyScene } from './scene-fixture';
import {
  GROUND_COLORS,
  WATER_BED_Y,
  WATER_SURFACE_Y,
  buildTerrain,
  decodeGround,
  groundTypeAt,
  hash01,
  maskRuns,
  surfaceHeightAt,
  terrainGeometry,
  terrainHeights,
  vertexColor,
  vertexGroundTypes,
  vertexHeight,
  waterGeometry,
  waterSurfaceMask,
} from './terrain';
import { Color } from 'three';

const field = decodeGround(tinyScene());

describe('hash01', () => {
  it('is deterministic and in [0, 1)', () => {
    for (let i = -50; i < 50; i++) {
      const value = hash01(i, i * 7, 3);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      expect(hash01(i, i * 7, 3)).toBe(value);
    }
    expect(hash01(1, 2, 0)).not.toBe(hash01(2, 1, 0));
  });
});

describe('ground decoding', () => {
  it('reads the ground type of every cell and null outside', () => {
    expect(groundTypeAt(field, 0, 0)).toBe('grass');
    expect(groundTypeAt(field, 2, 1)).toBe('water');
    expect(groundTypeAt(field, 3, 1)).toBe('bridge');
    expect(groundTypeAt(field, 1, 2)).toBe('cobble');
    expect(groundTypeAt(field, 4, 0)).toBeNull();
    expect(groundTypeAt(field, 0, -1)).toBeNull();
  });

  it('collects the cells around a vertex', () => {
    expect(vertexGroundTypes(field, 0, 0)).toEqual(['grass']);
    expect(vertexGroundTypes(field, 2, 1)).toEqual(['grass', 'water', 'grass', 'water']);
    expect(vertexGroundTypes(field, 4, 3)).toEqual(['dirt']);
  });
});

describe('vertex heights', () => {
  it('sinks vertices touching water to the stream bed', () => {
    expect(vertexHeight(['grass', 'water'], 3, 1)).toBe(WATER_BED_Y);
    expect(vertexHeight(['dirt', 'water'], 3, 1)).toBe(WATER_BED_Y);
  });

  it('keeps walkways flat', () => {
    expect(vertexHeight(['dirt'], 5, 5)).toBe(0);
    expect(vertexHeight(['grass', 'cobble'], 5, 5)).toBe(0);
    expect(vertexHeight(['rock', 'bridge'], 5, 5)).toBe(0);
  });

  it('adds bounded deterministic noise to grass, forest and rock', () => {
    const grass: number[] = [];
    const rock: number[] = [];
    for (let i = 0; i < 200; i++) {
      grass.push(vertexHeight(['grass', 'forest'], i, 3 * i));
      rock.push(vertexHeight(['grass', 'rock'], i, 3 * i));
    }
    expect(Math.max(...grass.map(Math.abs))).toBeLessThanOrEqual(0.15);
    expect(Math.max(...rock.map(Math.abs))).toBeLessThanOrEqual(0.4);
    expect(Math.max(...rock.map(Math.abs))).toBeGreaterThan(0.15);
    expect(new Set(grass).size).toBeGreaterThan(100);
    expect(vertexHeight(['grass'], 7, 9)).toBe(vertexHeight(['grass'], 7, 9));
  });
});

describe('vertex colours', () => {
  it('uses the ground colour with a small jitter', () => {
    const base = new Color(GROUND_COLORS.grass);
    const color = vertexColor(['grass'], 3, 4);
    expect(color.r / base.r).toBeCloseTo(color.g / base.g, 6);
    expect(Math.abs(color.g / base.g - 1)).toBeLessThanOrEqual(0.07 + 1e-9);
  });

  it('averages the colours of the surrounding cells', () => {
    const mixed = vertexColor(['dirt', 'cobble'], 0, 0);
    const jitter =
      mixed.r / ((new Color(GROUND_COLORS.dirt).r + new Color(GROUND_COLORS.cobble).r) / 2);
    expect(mixed.g).toBeCloseTo(
      ((new Color(GROUND_COLORS.dirt).g + new Color(GROUND_COLORS.cobble).g) / 2) * jitter,
      6,
    );
  });
});

describe('terrain geometry', () => {
  it('has one vertex per grid corner with the computed height and a colour', () => {
    const heights = terrainHeights(field);
    expect(heights.length).toBe(5 * 4);
    const geometry = terrainGeometry(field, heights);
    const position = geometry.getAttribute('position');
    expect(position.count).toBe(5 * 4);
    expect(geometry.getAttribute('color').count).toBe(5 * 4);
    expect(geometry.index?.count).toBe(4 * 3 * 6);
    for (let iz = 0; iz <= 3; iz++) {
      for (let ix = 0; ix <= 4; ix++) {
        const index = iz * 5 + ix;
        expect(position.getX(index)).toBeCloseTo(ix);
        expect(position.getZ(index)).toBeCloseTo(iz);
        expect(position.getY(index)).toBeCloseTo(heights[index] as number);
      }
    }
    // Every vertex of the water column sits on the bed.
    expect(heights[0 * 5 + 2]).toBeCloseTo(WATER_BED_Y);
    expect(heights[3 * 5 + 3]).toBeCloseTo(WATER_BED_Y);
    expect(heights[3 * 5 + 4]).toBe(0);
  });

  it('covers water cells and their neighbours with one surface quad per row run', () => {
    const mask = waterSurfaceMask(field);
    expect(maskRuns(mask, field.cols, field.rows)).toEqual([
      [0, 1, 4],
      [1, 1, 4],
      [2, 1, 4],
    ]);
    const water = waterGeometry(field);
    const position = water?.getAttribute('position');
    expect(position?.count).toBe(3 * 6);
    for (let i = 0; i < (position?.count ?? 0); i++) {
      expect(position?.getY(i)).toBeCloseTo(WATER_SURFACE_Y);
    }
  });

  it('has no water surface without water', () => {
    const dry = { ...field, cells: new Uint8Array(field.cells.length) };
    expect(waterGeometry(dry)).toBeNull();
  });

  it('samples the surface height bilinearly, never below the water surface', () => {
    const heights = terrainHeights(field);
    expect(surfaceHeightAt(field, heights, 0, 0)).toBeCloseTo(
      Math.max(heights[0] as number, WATER_SURFACE_Y),
    );
    expect(surfaceHeightAt(field, heights, 2.5, 1.5)).toBe(WATER_SURFACE_Y);
    expect(surfaceHeightAt(field, heights, 4, 3)).toBe(0);
    const mid = surfaceHeightAt(field, heights, 0.5, 0);
    expect(mid).toBeCloseTo(Math.max(((heights[0] as number) + (heights[1] as number)) / 2, -0.15));
    expect(surfaceHeightAt(field, heights, 99, -5)).toBe(surfaceHeightAt(field, heights, 4, 0));
    expect(surfaceHeightAt(field, heights, Number.NaN, 0)).toBe(0);
  });

  it('builds the terrain group with ground and water', () => {
    const terrain = buildTerrain(tinyScene());
    expect(terrain.group.children).toHaveLength(2);
    expect(terrain.heightAt(2.5, 1.5)).toBe(WATER_SURFACE_Y);
    terrain.dispose();
  });
});
