import { describe, expect, it } from 'vitest';
import { COAST, coastScene } from './fake-coast';
import { fakeField } from './fake-environment';
import { decodeGround } from './ground-palette';
import {
  SEA_SHORE_CAP_M,
  createSeaField,
  seaFieldOf,
  seaLevelOf,
  seaVertex,
  zoneOpenings,
} from './sea-field';
import { createTerrainHeights } from './terrain-heights';

const heights = createTerrainHeights(coastScene());
const sea = seaFieldOf(heights.ground)!;
const at = (x: number, z: number) => {
  const out: [number, number, number] = [0, 0, 0];
  seaVertex(sea, x, z, out);
  return { weight: out[0], distance: out[1], beach: out[2] };
};

describe('sea field (M6.3 §3.4)', () => {
  it('finds the sea through the opening of the zone edge and nothing without one', () => {
    expect(zoneOpenings(heights.ground)).toEqual([
      { side: 's', from: COAST.cliffX, to: COAST.width },
    ]);
    expect(at(120, 140).weight).toBe(1);
    expect(at(30, 30).weight).toBe(0);
    const lake = fakeField(80, 80, (col, row) =>
      col > 10 && col < 70 && row > 10 && row < 70 ? 'water' : 'grass',
    );
    expect(zoneOpenings(lake)).toEqual([]);
    expect(createSeaField(lake, [])).toBeNull();
    expect(seaFieldOf(lake)).toBeNull();
  });

  it('is built once per ground grid', () => {
    expect(seaFieldOf(heights.ground)).toBe(sea);
    expect(seaFieldOf(decodeGround(coastScene()))).not.toBe(sea);
  });

  it('measures the distance to the shore up to its cap', () => {
    expect(at(120, COAST.shoreZ).distance).toBe(0);
    expect(at(120, COAST.shoreZ + 10).distance).toBeCloseTo(10, 0);
    for (const value of sea.distance) expect(value).toBeLessThanOrEqual(SEA_SHORE_CAP_M);
    expect(at(112, COAST.depth).distance).toBeGreaterThan(40);
  });

  it('knows beaches from quays, piers and cliffs, without a hard edge between them', () => {
    expect(at(120, 95).beach).toBeGreaterThan(0.9);
    expect(at(90, 95).beach).toBeLessThan(0.1);
    // Rock breaks the waves too, at half their strength.
    expect(at(COAST.cliffX + 3, 140).beach).toBeCloseTo(0.48, 1);
    for (let x = 60; x < 135; x++) {
      expect(Math.abs(at(x, 96).beach - at(x + 1, 96).beach)).toBeLessThan(0.2);
    }
  });

  it('fades up the river mouth and takes the waterline with it', () => {
    expect(at(143, 92).weight).toBe(1);
    const up = [80, 70, 60, 50, 30].map((z) => at(143, z).weight);
    for (let i = 1; i < up.length; i++) expect(up[i]!).toBeLessThanOrEqual(up[i - 1]!);
    expect(up[0]).toBeGreaterThan(0.5);
    expect(up.at(-1)).toBe(0);
    expect(at(120, COAST.shoreZ).weight).toBe(1);
  });
});

describe('sea level (M6.3 §3.4)', () => {
  it('is the waterline of the beaches, never drained by the deep feet of quays and cliffs', () => {
    const level = seaLevelOf(heights.waterLevelAt, heights.ground, sea.openings);
    // The beach falls to −0.7 m at the coast line; the water stands 0.15 m below the last sand.
    expect(level).toBeGreaterThan(-1.1);
    expect(level).toBeLessThan(-0.6);
    for (const [x, z] of [
      [16, 150],
      [70, 91],
      [90, 100],
      [130, 90],
      [188, 158],
    ] as const) {
      expect(heights.waterLevelAt(x + 0.5, z + 0.5)).toBeCloseTo(level, 5);
    }
    // The river runs down to it.
    expect(heights.waterLevelAt(143.5, 30.5)).toBeGreaterThan(level + 0.8);
  });

  it('leaves no step of the old stream bed in front of the beach', () => {
    for (let z = 84; z < 100; z++) {
      expect(Math.abs(heights.groundAt(120, z) - heights.groundAt(120, z + 1))).toBeLessThan(0.3);
    }
    expect(heights.groundAt(143, 22) - heights.fieldAt(143, 22)).toBeCloseTo(-0.6, 5);
  });
});
