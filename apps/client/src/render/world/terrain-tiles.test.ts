import { describe, expect, it } from 'vitest';
import { fakeWorldVisuals } from './fake-assets';
import { hillsScene, tinyScene } from '../scene-fixture';
import { createTerrainHeights } from './terrain-heights';
import {
  LAND_ORDER,
  TERRAIN_TILE_M,
  buildFarArrays,
  buildTileArrays,
  planTerrainChannels,
  tileDistance,
  tileGeometry,
  tileLand,
  tileOrder,
  tileStepFor,
} from './terrain-tiles';

describe('terrain channels (M6.2 §10.2)', () => {
  it('without visuals related M4 types share a channel', () => {
    const plan = planTerrainChannels(null);
    expect(plan.textures.length).toBeLessThanOrEqual(8);
    expect(plan.channelOf.heath).toBe(plan.channelOf.forest);
    expect(plan.channelOf.ash).toBe(plan.channelOf.rock);
    expect(plan.channelOf.sand).toBe(plan.channelOf.ford);
    expect(plan.baseType[plan.channelOf.rock]).toBe('rock');
  });

  it('one channel per distinct texture, at most 8, M4 types first', () => {
    const plan = planTerrainChannels(fakeWorldVisuals());
    expect(plan.textures.length).toBeLessThanOrEqual(8);
    expect(new Set(plan.textures).size).toBe(plan.textures.length);
    expect(plan.baseType[plan.channelOf.grass]).toBe('grass');
    for (const type of ['sand', 'mud', 'heath', 'boardwalk', 'ash', 'ember', 'snow'] as const) {
      expect(plan.channelOf[type]).toBeGreaterThanOrEqual(0);
      expect(plan.channelOf[type]).toBeLessThan(plan.textures.length);
    }
  });
});

describe('the land of a tile', () => {
  const plan = planTerrainChannels(null);
  const bytes = (index = -1) => {
    const out = new Uint8Array(16);
    if (index >= 0) out[index] = 1;
    return out;
  };
  const towns = [{ x0: 300, z0: 1300, x1: 400, z1: 1400 }];
  const fires = [{ x0: 300, z0: 600, x1: 400, z1: 700 }];
  const land = (tz: number, region = bytes(), splatB = bytes()) =>
    tileLand({ tx: 4, tz }, { region, splatB }, plan, towns, fires);

  it('is old where nothing of the coast can be drawn', () => {
    expect(land(3)).toBe('old');
    // The coast looks different from z 1014 on: this tile ends at 1024.
    expect(land(15)).toBe('coast');
    expect(land(14)).toBe('old');
  });

  it('is coast with the smallest share of a meadow, wild with that of a region or of a field', () => {
    expect(land(3, bytes(6))).toBe('coast');
    for (const channel of [4, 5]) expect(land(3, bytes(channel))).toBe('wild');
    expect(land(3, bytes(), bytes(7))).toBe('wild');
    // The other weights are common channels.
    expect(land(3, bytes(), bytes(6))).toBe('old');
  });

  it('is wild where the volcano and the burning cracks reach', () => {
    expect([8, 9, 10, 11].map((tz) => land(tz))).toEqual(['old', 'wild', 'wild', 'old']);
  });

  it('is town where it touches the paving', () => {
    expect(land(20)).toBe('town');
    expect(land(19)).toBe('coast');
  });
});

describe('order of the ground', () => {
  it('draws the tiles after what stands on them, the nearest first, and the distance last', () => {
    const orders = [0, 40, 300, 9_000, 1e6].map(tileOrder);
    expect([...orders].sort((a, b) => a - b)).toEqual(orders);
    expect(orders[0]).toBeGreaterThan(0);
    expect(orders.at(-1)).toBeLessThan(LAND_ORDER.far);
    expect(LAND_ORDER.far).toBeLessThan(LAND_ORDER.ring);
  });
});

describe('terrain tiles', () => {
  const heights = createTerrainHeights(hillsScene());
  const plan = planTerrainChannels(null);

  it('builds a 1 m tile with the shared heights, normals and skirts', () => {
    const arrays = buildTileArrays(heights, plan, { tx: 1, tz: 0, step: 1 });
    expect(arrays.gridVertices).toBe(65 * 65);
    expect(arrays.positions.length / 3).toBe(65 * 65 + 4 * 65);
    // Vertex (x 64 + 40, z 30) = groundAt at that vertex.
    const v = 30 * 65 + 40;
    expect(arrays.positions[v * 3]).toBe(104);
    expect(arrays.positions[v * 3 + 2]).toBe(30);
    expect(arrays.positions[v * 3 + 1]).toBeCloseTo(heights.groundAt(104, 30), 5);
    // Normals are unit length and point up.
    for (let i = 0; i < arrays.gridVertices; i += 97) {
      const n = Math.hypot(
        arrays.normals[i * 3]!,
        arrays.normals[i * 3 + 1]!,
        arrays.normals[i * 3 + 2]!,
      );
      expect(n).toBeCloseTo(1, 4);
      expect(arrays.normals[i * 3 + 1]).toBeGreaterThan(0);
    }
    // Skirt vertices hang below their edge vertex.
    const skirt = arrays.gridVertices;
    expect(arrays.positions[skirt * 3 + 1]!).toBeLessThan(arrays.positions[1]!);
    expect(arrays.minY).toBeLessThan(arrays.maxY);
  });

  it('weights sum to 1 and mark snow, ember and walkways', () => {
    const arrays = buildTileArrays(heights, plan, { tx: 1, tz: 0, step: 1 });
    for (let v = 0; v < arrays.gridVertices; v += 31) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += arrays.splatA[v * 4 + k]! + arrays.splatB[v * 4 + k]!;
      expect(Math.abs(sum - 255)).toBeLessThanOrEqual(4);
    }
    // Snow patch at x ≥ 120, z < 8 (tile column 1: local x ≥ 56).
    const snowVertex = 3 * 65 + 60;
    expect(arrays.misc[snowVertex * 4]).toBe(255);
    // Road at z 70–72 lies in tile row 1.
    const road = buildTileArrays(heights, plan, { tx: 0, tz: 1, step: 1 });
    const roadVertex = (71 - 64) * 65 + 10;
    // Round 3: the feathered (≥ 2 cell) blend window: a 2 m road keeps about half its share at
    // the centre line and fades out over ~2 m on either side.
    expect(road.misc[roadVertex * 4 + 3]).toBeGreaterThanOrEqual(90);
    expect(road.misc[((75 - 64) * 65 + 10) * 4 + 3]).toBe(0);
  });

  it('2 m tiles have a quarter of the vertices and still match the heights', () => {
    const arrays = buildTileArrays(heights, plan, { tx: 0, tz: 0, step: 2 });
    expect(arrays.gridVertices).toBe(33 * 33);
    const v = 5 * 33 + 7;
    expect(arrays.positions[v * 3 + 1]).toBeCloseTo(heights.groundAt(14, 10), 5);
  });

  it('clips tiles to small maps and wraps them as three geometry', () => {
    const tiny = createTerrainHeights(tinyScene());
    const arrays = buildTileArrays(tiny, plan, { tx: 0, tz: 0, step: 1 });
    expect(arrays.gridVertices).toBe(5 * 4);
    const geometry = tileGeometry(arrays);
    expect(geometry.getAttribute('splatA').normalized).toBe(true);
    expect(geometry.index?.count).toBe((4 * 3 * 2 + 2 * (4 + 3) * 2) * 3);
    geometry.dispose();
  });

  it('distance and step rules', () => {
    expect(tileDistance(0, 0, 32, 32)).toBe(0);
    expect(tileDistance(2, 0, 32, 32)).toBe(TERRAIN_TILE_M * 2 - 32);
    expect(tileStepFor(50, 350)).toBe(1);
    expect(tileStepFor(300, 350)).toBe(2);
  });
});

describe('far mesh', () => {
  it('spans the height field at its spacing', () => {
    const heights = createTerrainHeights(hillsScene());
    const far = buildFarArrays(heights);
    expect(far.positions.length / 3).toBe(33 * 33);
    expect(far.index.length).toBe(32 * 32 * 6);
    const v = 16 * 33 + 26;
    expect(far.positions[v * 3 + 1]).toBeCloseTo(heights.fieldAt(104, 64), 4);
  });

  it('draws one part finer without a crack beside the coarse rest', () => {
    const heights = createTerrainHeights(hillsScene());
    const [coarse, fine] = [
      buildFarArrays(heights, 16, 2),
      buildFarArrays(heights, 16, 1, { x: 32, z: 64, size: 32 }),
    ];
    expect(fine.positions.length / 3).toBe(9 * 9);
    const [x0, z0] = [fine.positions[0], fine.positions[2]];
    expect([x0, z0]).toEqual([32, 64]);
    /** On the edge of the coarse mesh, linear between its vertices. */
    const edge = (x: number, z: number) => {
      const at = (i: number, j: number) => coarse.positions[(j * 17 + i) * 3 + 1] as number;
      const [fx, fz] = [x / 8, z / 8];
      const [i, j] = [Math.floor(fx), Math.floor(fz)];
      return fx === i
        ? at(i, j) + (at(i, Math.ceil(fz)) - at(i, j)) * (fz - j)
        : at(i, j) + (at(i + 1, j) - at(i, j)) * (fx - i);
    };
    let inner = 0;
    for (let v = 0; v < 81; v++) {
      const [x, y, z] = [0, 1, 2].map((k) => fine.positions[v * 3 + k]) as [number, number, number];
      if (x === 32 || x === 64 || z === 64 || z === 96) expect(y).toBeCloseTo(edge(x, z), 4);
      else {
        inner++;
        expect(y).toBeCloseTo(heights.fieldAt(x, z), 4);
      }
      // Light runs on over the border as in one mesh.
      const nx = fine.normals[v * 3] as number;
      const slope = heights.fieldAt(x - 4, z) - heights.fieldAt(x + 4, z);
      expect(Math.abs(nx - slope / Math.hypot(slope, 8))).toBeLessThan(0.12);
    }
    expect(inner).toBe(49);
  });

  it('uses a flat 16 m grid without a height field', () => {
    const heights = createTerrainHeights(tinyScene());
    const far = buildFarArrays(heights);
    expect(far.positions.length / 3).toBe(4);
  });
});
