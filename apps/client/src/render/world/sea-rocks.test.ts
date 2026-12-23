/** M6.3: rocks of the open sea stand in the water; the far islands have peaks, not flat tops. */
import type { MapProp } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { coastScene } from './fake-coast';
import {
  CRAG_SUNK_SHARE,
  ISLAND_FOOT_M,
  buildCragArrays,
  buildIslandArrays,
  cragFootM,
  cragOf,
  cragRadiusAt,
  isSeaRock,
  islandHeightAt,
  seaIslands,
  seaNeedles,
  type SeaCrag,
} from './sea-rocks';
import type { SeaOpening } from './sea-field';
import { createTerrainHeights, type TerrainHeights } from './terrain-heights';

const LEVEL = -1;
const BAY: SeaOpening[] = [{ side: 's', from: 340, to: 740 }];
const rock = (x: number, z: number, scale: number, model: MapProp['model'] = 'rock_large') =>
  ({ model, x, z, rot: 0, scale }) satisfies MapProp;

describe('rocks in the sea', () => {
  const crags: SeaCrag[] = [
    ...[0.65, 1, 1.6, 2.15, 2.6, 3.4, 4.2].map((scale, k) =>
      cragOf(rock(700 + k * 20, 1450, scale)),
    ),
    ...seaNeedles(1536, BAY),
  ];

  it('go on far enough under the water', () => {
    for (const crag of crags) {
      const { positions } = buildCragArrays([crag], LEVEL);
      let low = Infinity;
      let high = -Infinity;
      for (let i = 1; i < positions.length; i += 3) {
        low = Math.min(low, positions[i]!);
        high = Math.max(high, positions[i]!);
      }
      expect(low).toBeLessThan(LEVEL - 0.8);
      const share = (LEVEL - low) / (high - low);
      expect(share).toBeGreaterThanOrEqual(CRAG_SUNK_SHARE - 0.06);
      if (crag.height > 6) expect(cragFootM(crag.height)).toBeGreaterThanOrEqual(6);
      expect(high - LEVEL).toBeGreaterThan(crag.height * 0.6);
    }
  });

  it('wear their foam exactly on the waterline', () => {
    for (const crag of crags) {
      const { foam } = buildCragArrays([crag], LEVEL);
      for (let v = 0; v < foam.positions.length / 3; v++) {
        const dx = foam.positions[v * 3]! - crag.x;
        const dz = foam.positions[v * 3 + 2]! - crag.z;
        const flank = cragRadiusAt(crag, Math.atan2(dz, dx), 0);
        expect(Math.abs(foam.positions[v * 3 + 1]! - LEVEL)).toBeLessThan(0.1);
        const distance = Math.hypot(dx, dz);
        if (foam.coords[v * 2] === 0) expect(distance).toBeLessThan(flank);
        else expect(distance).toBeGreaterThan(flank + 0.4);
      }
      // Every triangle of the ring faces the sky.
      const p = foam.positions;
      for (let i = 0; i < foam.index.length; i += 3) {
        const [a, b, c] = [foam.index[i]! * 3, foam.index[i + 1]! * 3, foam.index[i + 2]! * 3];
        const up =
          (p[b + 2]! - p[a + 2]!) * (p[c]! - p[a]!) - (p[b]! - p[a]!) * (p[c + 2]! - p[a + 2]!);
        expect(up).toBeGreaterThan(0);
      }
    }
  });

  it('are closed bodies that face outwards', () => {
    for (const crag of crags) {
      const { positions, colors, above } = buildCragArrays([crag], LEVEL);
      expect(positions.every(Number.isFinite)).toBe(true);
      expect(colors).toHaveLength(positions.length);
      expect(above).toHaveLength(positions.length / 3);
      let outward = 0;
      let faces = 0;
      for (let o = 0; o < positions.length; o += 9) {
        const at = (k: number) =>
          [positions[o + k * 3]!, positions[o + k * 3 + 1]!, positions[o + k * 3 + 2]!] as const;
        const [a, b, c] = [at(0), at(1), at(2)];
        const u = b.map((v, i) => v - a[i]!) as [number, number, number];
        const v = c.map((w, i) => w - a[i]!) as [number, number, number];
        const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        if (Math.hypot(...n) < 1e-6) continue;
        faces++;
        const middle = [0, 1, 2].map((i) => (a[i]! + b[i]! + c[i]!) / 3);
        const dot =
          n[0]! * (middle[0]! - crag.x) +
          n[1]! * (middle[1]! - LEVEL + 4) +
          n[2]! * (middle[2]! - crag.z);
        if (dot > 0) outward++;
      }
      expect(outward / faces).toBeGreaterThan(0.94);
    }
  });

  it('are only the boulders out in the sea of the coast', () => {
    const plain = createTerrainHeights(coastScene());
    // The synthetic coast lies in the north of the zone: shift the question, not the scene.
    const south: TerrainHeights = {
      ...plain,
      groundTypeAt: (x, z) => plain.groundTypeAt(x, z - 1100),
    };
    expect(isSeaRock(rock(120, 130, 1), plain)).toBe(false);
    expect(isSeaRock(rock(30, 1150, 1), south)).toBe(false);
    expect(isSeaRock(rock(120, 1100 + 130, 1, 'tree_oak'), south)).toBe(false);
  });
});

describe('far islands', () => {
  const islands = seaIslands(1536, BAY);

  it('stand in two rows far out, within a small budget', () => {
    expect(seaIslands(1536, [])).toEqual([]);
    expect(seaNeedles(1536, [])).toEqual([]);
    expect(islands.filter((island) => island.haze === 0).length).toBeGreaterThanOrEqual(5);
    expect(islands.filter((island) => island.haze === 1).length).toBeGreaterThanOrEqual(3);
    for (const island of islands) expect(island.z - island.halfZ).toBeGreaterThan(1536 + 400);
    const { positions, info, index } = buildIslandArrays(islands, LEVEL);
    expect(index.length / 3).toBeLessThan(10_000);
    expect(info).toHaveLength((positions.length / 3) * 2);
  });

  it('have uneven peaks and sink into the sea on all sides', () => {
    for (const island of islands) {
      const profile = Array.from({ length: 81 }, (_, i) => {
        const u = (i / 80) * 2 - 1;
        let top = -Infinity;
        for (let v = -1; v <= 1; v += 0.2) top = Math.max(top, islandHeightAt(island, u, v));
        return top;
      });
      const summit = Math.max(...profile);
      expect(summit).toBeGreaterThan(island.height * 0.6);
      // No straight cut: hardly any of the skyline lies level with the summit.
      expect(profile.filter((h) => h > summit - island.height * 0.03).length).toBeLessThan(12);
      for (const k of [-1, -0.5, 0, 0.5, 1]) {
        expect(islandHeightAt(island, 1, k)).toBeCloseTo(-ISLAND_FOOT_M, 5);
        expect(islandHeightAt(island, k, -1)).toBeCloseTo(-ISLAND_FOOT_M, 5);
      }
    }
  });
});
