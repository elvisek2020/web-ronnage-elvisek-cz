import { describe, expect, it } from 'vitest';
import { crossingScene, tinyScene } from './scene-fixture';
import {
  FORD_BED_Y,
  FORD_SURFACE_Y,
  GROUND_COLORS,
  WATER_BED_Y,
  WATER_SURFACE_Y,
  buildTerrain,
  decodeGround,
  fordStones,
  fordSurfaceGeometry,
  groundMask,
  groundTypeAt,
  hash01,
  maskRuns,
  surfaceHeightAt,
  terrainGeometry,
  terrainHeights,
  terrainShades,
  vertexColor,
  vertexShade,
  waterScroll,
  vertexGroundTypes,
  vertexHeight,
  waterGeometry,
  waterSurfaceMask,
} from './terrain';
import type { Mesh } from 'three';
import { Color, InstancedMesh, type MeshLambertMaterial } from 'three';
import { ALL_WORLD_TEXTURES, fakeRegistry, fakeWorldVisuals } from './world/fake-assets';
import { fakeEnvironment } from './world/fake-environment';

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

describe('ford (M4.2)', () => {
  const crossing = decodeGround(crossingScene());

  it('has a shallow bed, far above the deep stream bed', () => {
    expect(vertexHeight(['ford'], 3, 3)).toBe(FORD_BED_Y);
    expect(vertexHeight(['ford', 'dirt'], 3, 3)).toBe(FORD_BED_Y);
    expect(vertexHeight(['ford', 'water'], 3, 3)).toBe(WATER_BED_Y);
    expect(FORD_BED_Y).toBeGreaterThan(WATER_SURFACE_Y);
    expect(FORD_SURFACE_Y).toBeGreaterThan(FORD_BED_Y);
    expect(FORD_SURFACE_Y).toBeLessThan(0);
    const heights = terrainHeights(crossing);
    // Vertex (2, 2) touches only ford cells.
    expect(heights[2 * 6 + 2]).toBeCloseTo(FORD_BED_Y);
    // Figures wade in the ford (on its bed), not on the deep stream bed.
    expect(surfaceHeightAt(crossing, heights, 2.5, 2)).toBeCloseTo(FORD_BED_Y);
  });

  it('looks clearly different from deep water (lighter, sandy)', () => {
    const ford = new Color(GROUND_COLORS.ford);
    const water = new Color(GROUND_COLORS.water);
    const luminance = (c: Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    expect(luminance(ford)).toBeGreaterThan(luminance(water) * 2);
    // Sand: more red than blue (the deep bed is blue-green).
    expect(ford.r).toBeGreaterThan(ford.b);
    expect(water.b).toBeGreaterThan(water.r);
  });

  it('gets its own thin surface; the deep water surface leaves the ford out', () => {
    expect(Array.from(groundMask(crossing, 'ford'))).toEqual([
      0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0, 0,
    ]);
    expect(maskRuns(waterSurfaceMask(crossing), crossing.cols, crossing.rows)).toEqual([
      [0, 0, 5],
      [1, 0, 1],
      [1, 4, 5],
      [2, 0, 1],
      [2, 4, 5],
      [3, 0, 5],
    ]);
    const surface = fordSurfaceGeometry(crossing);
    const position = surface?.getAttribute('position');
    expect(position?.count).toBe(2 * 6);
    for (let i = 0; i < (position?.count ?? 0); i++) {
      expect(position?.getY(i)).toBeCloseTo(FORD_SURFACE_Y);
      expect(position?.getX(i)).toBeGreaterThanOrEqual(1);
      expect(position?.getX(i)).toBeLessThanOrEqual(4);
    }
    expect(fordSurfaceGeometry(field)).toBeNull();
  });

  it('places deterministic stepping stones inside ford cells only', () => {
    const big = {
      ...crossing,
      cols: 40,
      rows: 40,
      cells: new Uint8Array(1600).fill(crossing.palette.indexOf('ford')),
    };
    const stones = fordStones(big);
    expect(stones.length).toBeGreaterThan(1600 * 0.2);
    expect(stones.length).toBeLessThan(1600 * 0.4);
    expect(fordStones(big)).toEqual(stones);
    for (const stone of stones) {
      expect(groundTypeAt(big, Math.floor(stone.x), Math.floor(stone.z))).toBe('ford');
      expect(stone.radius).toBeGreaterThan(0.2);
      expect(stone.radius).toBeLessThan(0.4);
    }
    expect(fordStones(field)).toEqual([]);
  });

  it('builds ground, water, ford surface and stones', () => {
    const terrain = buildTerrain(crossingScene());
    const names = terrain.group.children.map((child) => child.name);
    expect(names).toContain('terrain:ford');
    const stones = terrain.group.children.find((child) => child instanceof InstancedMesh);
    expect(stones === undefined || stones.name === 'terrain:ford_stones').toBe(true);
    expect(terrain.heightAt(2.5, 2)).toBeCloseTo(FORD_BED_Y);
    terrain.dispose();
    expect(terrain.group.parent).toBeNull();
  });
});

describe('textured terrain (M4.3)', () => {
  const assets = (registry: ReturnType<typeof fakeRegistry>) => ({
    registry,
    visuals: fakeWorldVisuals(),
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const materialOf = (terrain: ReturnType<typeof buildTerrain>, name: string) =>
    (terrain.group.getObjectByName(name) as Mesh).material as MeshLambertMaterial;

  it('keeps the per-vertex brightness jitter separately for the textured material', () => {
    const shades = terrainShades(field);
    expect(shades).toHaveLength((field.cols + 1) * (field.rows + 1));
    const color = vertexColor(['grass'], 2, 1);
    const base = new Color(GROUND_COLORS.grass);
    expect(color.r / base.r).toBeCloseTo(vertexShade(2, 1));
    expect(shades[1 * (field.cols + 1) + 2]).toBeCloseTo(vertexShade(2, 1));
  });

  it('gives the water surfaces UVs in metres', () => {
    const water = waterGeometry(field)!;
    const uv = water.getAttribute('uv');
    const position = water.getAttribute('position');
    expect(uv.count).toBe(position.count);
    for (let i = 0; i < uv.count; i++) {
      expect(uv.getX(i)).toBe(position.getX(i));
      expect(uv.getY(i)).toBe(position.getZ(i));
    }
  });

  it('swaps in the splatted ground and textured water once loaded, flat on demand', async () => {
    const registry = fakeRegistry({}, ALL_WORLD_TEXTURES);
    const terrain = buildTerrain(crossingScene(), assets(registry));
    const flatGround = materialOf(terrain, 'terrain:ground');
    terrain.setQuality({ terrain: 'flat', waterAnimated: false });
    expect(registry.requests).toEqual([]);
    terrain.setQuality({ terrain: 'textured', waterAnimated: true });
    await settle();
    const ground = terrain.group.getObjectByName('terrain:ground') as Mesh;
    expect(ground.material).not.toBe(flatGround);
    expect((ground.material as MeshLambertMaterial).name).toBe('terrain:textured');
    expect(ground.geometry.getAttribute('splatA')).toBeDefined();
    expect(materialOf(terrain, 'terrain:water').map).not.toBeNull();
    expect(materialOf(terrain, 'terrain:ford').map).not.toBeNull();
    // Own copy of the water texture, scaled to tile_m.
    const map = materialOf(terrain, 'terrain:water').map!;
    expect(map.repeat.x).toBeCloseTo(1 / 6);
    terrain.setQuality({ terrain: 'flat', waterAnimated: false });
    expect(materialOf(terrain, 'terrain:ground')).toBe(flatGround);
    expect(materialOf(terrain, 'terrain:water').map).toBeNull();
    terrain.dispose();
  });

  it('stays flat when every texture fails or without assets', async () => {
    const registry = fakeRegistry({}, []);
    const failing = buildTerrain(crossingScene(), assets(registry));
    const flat = materialOf(failing, 'terrain:ground');
    failing.setQuality({ terrain: 'textured', waterAnimated: true });
    await settle();
    expect(materialOf(failing, 'terrain:ground')).toBe(flat);
    expect(materialOf(failing, 'terrain:water').map).toBeNull();
    const none = buildTerrain(crossingScene());
    none.setQuality({ terrain: 'textured', waterAnimated: true });
    await settle();
    expect(materialOf(none, 'terrain:ground')).toBe(flat);
  });

  it('scrolls the water by flow / tile repeats per second, wrapped to [0, 1)', () => {
    expect(waterScroll(0, 0.12, 6)).toBe(0);
    expect(waterScroll(10_000, 0.12, 6)).toBeCloseTo(0.2);
    expect(waterScroll(60_000, 0.12, 6)).toBeCloseTo(0.2);
    expect(waterScroll(1000, 0.12, 0)).toBe(0);
    expect(waterScroll(Number.NaN, 0.12, 6)).toBe(0);
  });
});

describe('terrain detail and shader water (M4.3.1)', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const assets = () => ({
    registry: fakeRegistry({}, ALL_WORLD_TEXTURES),
    visuals: fakeWorldVisuals(),
  });
  const groundOf = (terrain: ReturnType<typeof buildTerrain>) =>
    (terrain.group.getObjectByName('terrain:ground') as Mesh).material as MeshLambertMaterial;
  const high = {
    terrain: 'textured',
    waterAnimated: true,
    terrainDetail: true,
    waterDetail: true,
  } as const;
  const low = {
    terrain: 'flat',
    waterAnimated: false,
    terrainDetail: false,
    waterDetail: false,
  } as const;

  it('swaps in the smooth detail terrain with an environment, the M4.3 splat without detail', async () => {
    const terrain = buildTerrain(crossingScene(), assets(), fakeEnvironment());
    expect(terrain.field.cols).toBe(5);
    terrain.setQuality(high);
    await settle();
    expect(groundOf(terrain).name).toBe('terrain:detail');
    expect(groundOf(terrain).flatShading).toBe(false);
    terrain.setQuality({ ...high, terrainDetail: false });
    expect(groundOf(terrain).name).toBe('terrain:textured');
    expect(groundOf(terrain).flatShading).toBe(true);
    terrain.setQuality(low);
    expect(groundOf(terrain).name).not.toContain('terrain:');
    terrain.dispose();
  });

  it('never uses detail without an environment', async () => {
    const terrain = buildTerrain(crossingScene(), assets(), null);
    terrain.setQuality(high);
    await settle();
    expect(groundOf(terrain).name).toBe('terrain:textured');
    expect(terrain.group.getObjectByName('terrain:water_detail')).toBeUndefined();
    terrain.dispose();
  });

  it('draws the stream with the depth-tinted shader water and the ford with its calm variant', () => {
    const terrain = buildTerrain(crossingScene(), null, fakeEnvironment());
    terrain.setQuality(high);
    const detail = terrain.group.getObjectByName('terrain:water_detail') as Mesh;
    const plain = terrain.group.getObjectByName('terrain:water') as Mesh;
    const ford = terrain.group.getObjectByName('terrain:ford') as Mesh;
    expect(detail.visible).toBe(true);
    expect(plain.visible).toBe(false);
    expect(detail.geometry.getAttribute('waterDepth')).toBeDefined();
    expect((ford.material as MeshLambertMaterial).name).toBe('water:ford_detail');
    // Low: the M4.3 flat water again, no shader water.
    terrain.setQuality(low);
    expect(detail.visible).toBe(false);
    expect(plain.visible).toBe(true);
    expect((ford.material as MeshLambertMaterial).name).not.toBe('water:ford_detail');
    terrain.dispose();
  });
});
