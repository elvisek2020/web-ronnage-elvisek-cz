import { describe, expect, it } from 'vitest';
import { fakeWorldVisuals } from './fake-assets';
import { hillsScene, tinyScene } from '../scene-fixture';
import { createTerrainHeights } from './terrain-heights';
import {
  TERRAIN_TILE_M,
  buildFarArrays,
  buildTileArrays,
  planTerrainChannels,
  tileDistance,
  tileGeometry,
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

  it('uses a flat 16 m grid without a height field', () => {
    const heights = createTerrainHeights(tinyScene());
    const far = buildFarArrays(heights);
    expect(far.positions.length / 3).toBe(4);
  });
});
