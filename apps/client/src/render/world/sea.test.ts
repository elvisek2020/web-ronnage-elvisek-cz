import type { Mesh } from 'three';
import { Vector3, type Material } from 'three';
import { describe, expect, it } from 'vitest';
import { QUALITY_PROFILES } from '../../settings/quality';
import { COAST, coastScene } from './fake-coast';
import { hillsScene } from '../scene-fixture';
import { fakeAtmosphereUniforms } from './fake-uniforms';
import type { GroundField } from './ground-palette';
import { buildRingArrays, ringChunkIndices, ringColumns, seaPull } from './mountain-ring';
import { SEA_REACH_M, buildSeaArrays, createSea, zoneOpenings, type SeaOpening } from './sea';
import { seaFieldOf } from './sea-field';
import { createTerrainHeights } from './terrain-heights';

/** `cols` × 2 cells of 4 m; the last row is water where `wet` says so. */
function field(cols: number, wet: (col: number) => boolean): GroundField {
  const cells = new Uint8Array(cols * 2);
  for (let col = 0; col < cols; col++) if (wet(col)) cells[cols + col] = 1;
  return { cols, rows: 2, cellSize: 4, palette: ['grass', 'water'], cells };
}
const BAY: SeaOpening[] = [{ side: 's', from: 340, to: 740 }];

describe('M6.3 open sea (docs/milestones/M6.3.md §3.4)', () => {
  it('finds runs of at least 64 m of water in the last ground row', () => {
    expect(zoneOpenings(field(64, (c) => c >= 10 && c < 40))).toEqual([
      { side: 's', from: 40, to: 160 },
    ]);
    expect(zoneOpenings(field(64, (c) => c >= 48))).toEqual([{ side: 's', from: 192, to: 256 }]);
    expect(zoneOpenings(field(64, (c) => c >= 10 && c < 25))).toEqual([]);
    expect(zoneOpenings({ ...field(8, () => false), palette: ['grass'] })).toEqual([]);
  });

  it('is one level half disc that starts exactly on the zone edge, within its budget', () => {
    const arrays = buildSeaArrays(1536, BAY, -1, null);
    expect(arrays.index.length / 3).toBeLessThanOrEqual(3000);
    let onEdge = 0;
    let reach = 0;
    for (let v = 0; v < arrays.positions.length; v += 3) {
      expect(arrays.positions[v + 1]).toBe(-1);
      expect(arrays.positions[v + 2]).toBeGreaterThanOrEqual(1536);
      if (arrays.positions[v + 2] === 1536) onEdge++;
      reach = Math.max(reach, arrays.positions[v + 2]! - 1536);
    }
    expect(onEdge).toBeGreaterThan(30);
    expect(reach).toBeCloseTo(SEA_REACH_M, 0);
    // Every triangle faces up.
    const p = arrays.positions;
    for (let i = 0; i < arrays.index.length; i += 3) {
      const [a, b, c] = [arrays.index[i]! * 3, arrays.index[i + 1]! * 3, arrays.index[i + 2]! * 3];
      const up =
        (p[b + 2]! - p[a + 2]!) * (p[c]! - p[a]!) - (p[b]! - p[a]!) * (p[c + 2]! - p[a + 2]!);
      expect(up).toBeGreaterThan(-1e-6);
    }
  });

  it('carries the attributes of the water inside across the edge', () => {
    const heights = createTerrainHeights(coastScene());
    const sea = seaFieldOf(heights.ground)!;
    const arrays = buildSeaArrays(COAST.depth, sea.openings, -1, sea);
    for (let v = 0; v < arrays.positions.length / 3; v++) {
      const x = arrays.positions[v * 3]!;
      if (arrays.positions[v * 3 + 2] !== COAST.depth || x < 0 || x > COAST.width) continue;
      const i = (sea.rows - 1) * sea.stride + Math.round(x);
      expect(arrays.seas[v * 3 + 1]).toBeCloseTo(sea.distance[i]!, 5);
      expect(arrays.depths[v]).toBe(1);
    }
  });

  it('builds nothing without an opening', () => {
    const heights = createTerrainHeights(hillsScene());
    expect(createSea(heights, [], fakeAtmosphereUniforms())).toBeNull();
  });

  it('lies at the level of the edge water and follows the quality preset', () => {
    const heights = createTerrainHeights(coastScene());
    const sea = createSea(heights, zoneOpenings(heights.ground), fakeAtmosphereUniforms())!;
    expect(sea.level).toBeCloseTo(heights.waterLevelAt(100, COAST.depth - 0.5), 2);
    const part = (name: string) => sea.group.getObjectByName(name) as Mesh;
    const material = () => (part('sea:surface').material as Material).name;
    sea.setQuality(QUALITY_PROFILES.low);
    expect(material()).toBe('water:plain_sea');
    // Tucked under the opaque water inside: no gap and no doubled sheet along the zone edge.
    expect(part('sea:surface').position.z).toBeLessThan(-1);
    expect(part('sea:surface').position.y).toBeLessThan(0);
    expect(part('sea:islands').visible).toBe(false);
    expect(part('sea:crags').visible).toBe(true);
    sea.setQuality(QUALITY_PROFILES.high);
    expect(material()).toBe('water:world_sea');
    expect(part('sea:surface').position.toArray()).toEqual([0, 0, 0]);
    expect(part('sea:islands').visible).toBe(true);
    // Far north the ridge and the fog hide it.
    sea.update(new Vector3(100, 20, COAST.depth + 50));
    expect(sea.group.visible).toBe(true);
    sea.update(new Vector3(100, 20, COAST.depth - 1200));
    expect(sea.group.visible).toBe(false);
    sea.dispose();
  });
});

describe('M6.3 mountain ring of a deep zone', () => {
  const rim = (x: number, z: number) => 20 + Math.sin(x / 90) * 6 + Math.cos(z / 70) * 5;

  it('keeps the skyline of the northern square bit for bit', () => {
    const old = buildRingArrays(1024, 1024, rim, [], [{ x: 60, z: 140 }]);
    const deep = buildRingArrays(1024, 1536, rim, [], [{ x: 60, z: 140 }], BAY);
    const radial = old.positions.length / 3 / 960;
    // Columns 0–358 (north to south-east) and the last 358 (south-west to north).
    const east = 359 * radial * 3;
    expect(deep.positions.subarray(0, east)).toEqual(old.positions.subarray(0, east));
    expect(deep.normals.subarray(0, east)).toEqual(old.normals.subarray(0, east));
    const west = 358 * radial * 3;
    expect(deep.positions.slice(-west)).toEqual(old.positions.slice(-west));
    expect(deep.normals.slice(-west)).toEqual(old.normals.slice(-west));
    expect([...deep.columnIds.slice(-3)]).toEqual([957, 958, 959]);
  });

  it('walks once around the zone without crossing columns', () => {
    for (const depth of [700, 1024, 1536, 2048]) {
      const columns = ringColumns(1024, depth);
      expect(new Set(columns.map((column) => column.id)).size).toBe(columns.length);
      for (let i = 0; i < columns.length; i++) {
        const a = columns[i]!;
        const b = columns[(i + 1) % columns.length]!;
        expect(Math.hypot(a.dx, a.dz)).toBeCloseTo(1, 9);
        // On the edge, a small step apart, directions turning one way only.
        const onEdge = [a.ex, a.ez, 1024 - a.ex, depth - a.ez].some((d) => Math.abs(d) < 1e-6);
        expect(onEdge).toBe(true);
        expect(Math.hypot(a.ex - b.ex, a.ez - b.ez)).toBeLessThan(12);
        expect(a.dx * b.dz - a.dz * b.dx).toBeGreaterThan(0);
      }
    }
  });

  it('leaves the ring identical without openings and sinks it inside one', () => {
    const plain = buildRingArrays(1024, 1536, () => 5);
    expect(buildRingArrays(1024, 1536, () => 5, [], [], []).positions).toEqual(plain.positions);
    const open = buildRingArrays(1024, 1536, () => -6, [], [], BAY);
    let seen = 0;
    for (let v = 0; v < open.positions.length; v += 3) {
      const x = open.positions[v]!;
      const z = open.positions[v + 2]!;
      if (z < 1540 || Math.abs(x - 512) > 100) continue;
      seen++;
      expect(open.positions[v + 1]).toBeLessThan(-1.5);
    }
    expect(seen).toBeGreaterThan(100);
  });

  it('ends the mountains beside the bay as capes', () => {
    expect(seaPull(540, 1600, 1536, BAY)).toBe(1);
    expect(seaPull(540, 1500, 1536, BAY)).toBe(0);
    expect(seaPull(540, 1600, 1536, [])).toBe(0);
    expect(seaPull(100, 1550, 1536, BAY)).toBeLessThan(0.2);
    expect(seaPull(100, 1536 + 300, 1536, BAY)).toBe(1);
    expect(seaPull(980, 1536 + 300, 1536, BAY)).toBe(1);
  });

  it('is drawn in chunks that hold every triangle above the sea once', () => {
    const plain = buildRingArrays(1024, 1024, rim);
    const chunks = ringChunkIndices(plain, 8);
    expect(chunks).toHaveLength(8);
    expect(chunks.reduce((sum, chunk) => sum + chunk.length, 0)).toBe(plain.index.length);
    expect(chunks[0]!.slice(0, 6)).toEqual(plain.index.slice(0, 6));
    const open = buildRingArrays(1024, 1536, rim, [], [], BAY);
    const drawn = ringChunkIndices(open, 8).reduce((sum, chunk) => sum + chunk.length, 0);
    expect(drawn).toBeLessThan(open.index.length * 0.92);
  });
});
