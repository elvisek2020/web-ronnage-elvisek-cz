import { GROUND_TYPES, BIOMES } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { syntheticWorldScene } from './atlas-fixture';
import {
  ATLAS_MAX_PX,
  atlasPxPerM,
  chamferDistance,
  crownDensityFactor,
  createAtlasPainter,
  treeDensityTable,
} from './atlas-paint';
import { groundPigmentTable } from './atlas-palette';

const pixel = (data: Uint8ClampedArray, width: number, x: number, y: number) => {
  const o = (y * width + x) * 4;
  return [data[o] as number, data[o + 1] as number, data[o + 2] as number, data[o + 3] as number];
};

describe('atlas scale', () => {
  it('paints 2 px per metre up to a 3072 px edge', () => {
    expect(atlasPxPerM(256, 256)).toBe(2);
    expect(atlasPxPerM(1024, 1024)).toBe(2);
    expect(atlasPxPerM(1024, 1536)).toBe(2);
    expect(atlasPxPerM(3072, 512)).toBe(1);
    expect(ATLAS_MAX_PX).toBe(3072);
  });
});

describe('chamferDistance', () => {
  it('measures metres to the nearest source cell (1 and √2 steps)', () => {
    const cols = 7;
    const source = new Uint8Array(cols * cols);
    source[3 * cols + 3] = 1;
    const d = chamferDistance(source, cols, cols, 1);
    expect(d[3 * cols + 3]).toBe(0);
    expect(d[3 * cols + 4]).toBe(1);
    expect(d[2 * cols + 2]).toBeCloseTo(Math.SQRT2);
    expect(d[0]).toBeCloseTo(3 * Math.SQRT2);
    expect(d[3 * cols + 0]).toBe(3);
  });

  it('stops at the cap', () => {
    const d = chamferDistance(new Uint8Array(16), 4, 4, 1, 5);
    expect(Math.max(...d)).toBe(5);
  });
});

describe('palette tables', () => {
  it('has a pigment for every biome and ground and tree density only off the valley scatter', () => {
    const pigment = groundPigmentTable();
    expect(pigment).toHaveLength(BIOMES.length * GROUND_TYPES.length * 3);
    for (const value of pigment) expect(value).toBeGreaterThanOrEqual(0);
    const density = treeDensityTable();
    const at = (biome: string, ground: string) =>
      density[
        BIOMES.indexOf(biome as never) * GROUND_TYPES.length + GROUND_TYPES.indexOf(ground as never)
      ];
    expect(at('valley', 'grass')).toBe(0);
    expect(at('valley', 'forest')).toBeGreaterThan(0);
    expect(at('dusk_forest', 'forest')).toBeGreaterThan(at('valley', 'forest') as number);
    expect(at('ash_waste', 'water')).toBe(0);
    // M4.17: woods one can see and fight in: crowns with clearings, never a closed canopy (0.9).
    for (const biome of ['harbor_vale', 'dusk_forest', 'alder_wood']) {
      expect(at(biome, 'forest')).toBeGreaterThan(0.45);
      expect(at(biome, 'forest')).toBeLessThan(0.75);
    }
  });
});

describe('woods as they are in the world (M4.17)', () => {
  it('draws few crowns where mobs live and the stands of the dark woods', () => {
    expect(crownDensityFactor('valley', 100, 100)).toBe(1);
    expect(crownDensityFactor('glades', 320, 200)).toBeLessThan(0.5); // glades_1
    expect(crownDensityFactor('dusk_forest', 850, 80)).toBeLessThan(0.3); // dusk_forest_2
    const between = [];
    for (let z = 110; z < 170; z += 4)
      for (let x = 680; x < 800; x += 4) between.push(crownDensityFactor('dusk_forest', x, z));
    expect(Math.max(...between)).toBeGreaterThan(1.3);
    expect(Math.min(...between)).toBeLessThan(0.6);
  });
});

describe('createAtlasPainter', () => {
  it('paints the whole image deterministically, in slices or at once', () => {
    const scene = syntheticWorldScene(128);
    const once = createAtlasPainter(scene);
    expect(once.step(Infinity)).toBe(true);
    const sliced = createAtlasPainter(scene);
    let steps = 0;
    while (!sliced.step(17)) steps++;
    expect(steps).toBeGreaterThan(5);
    expect(sliced.done).toBe(true);
    expect(sliced.rowsDone).toBe(256);
    expect(Buffer.from(sliced.raster.data).equals(Buffer.from(once.raster.data))).toBe(true);
    // Every pixel is opaque.
    for (let i = 3; i < once.raster.data.length; i += 4) {
      if (once.raster.data[i] !== 255) throw new Error(`transparent pixel ${i}`);
    }
  });

  it('water reads blue, deep water darker than its shore, snow light, forest dark', () => {
    const scene = syntheticWorldScene(128);
    const painter = createAtlasPainter(scene);
    painter.step(Infinity);
    const { data, width, pxPerM } = painter.raster;
    const at = (xM: number, zM: number) =>
      pixel(data, width, Math.floor(xM * pxPerM), Math.floor(zM * pxPerM));
    const lakeCentre = at(128 * 0.6, 128 * 0.45);
    const lakeEdge = at(128 * 0.6 + 128 * 0.17, 128 * 0.45);
    expect(lakeCentre[2]).toBeGreaterThan(lakeCentre[0] as number);
    const sum = (p: number[]) => (p[0] as number) + (p[1] as number) + (p[2] as number);
    expect(sum(lakeCentre)).toBeLessThan(sum(lakeEdge));
    const snow = at(128 * 0.8, 128 * 0.8);
    expect(sum(snow)).toBeGreaterThan(500);
    const grass = at(128 * 0.2, 128 * 0.7);
    const forest = at(128 * 0.1, 128 * 0.1);
    expect(sum(forest)).toBeLessThan(sum(grass));
  });

  it('a scene without heights or biomes still paints (flat, valley palette)', () => {
    const scene = syntheticWorldScene(64, false);
    delete scene.biome;
    const painter = createAtlasPainter(scene);
    expect(painter.step(Infinity)).toBe(true);
    expect(painter.raster.width).toBe(128);
  });

  it('a broken ground grid paints plain paper instead of throwing', () => {
    const scene = syntheticWorldScene(32, false);
    scene.ground = { ...scene.ground, runs: [5, 0] };
    const painter = createAtlasPainter(scene);
    expect(painter.done).toBe(true);
    expect(pixel(painter.raster.data, painter.raster.width, 3, 3)[3]).toBe(255);
  });
});
