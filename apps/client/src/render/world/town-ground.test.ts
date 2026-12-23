/** M6.3: what the paving of the town is used for, and the waterline at its quay. */
import type { MapProp } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { COAST, coastScene } from './fake-coast';
import { seaFieldOf, seaLevelOf } from './sea-field';
import { createTerrainHeights } from './terrain-heights';
import { planTerrainChannels } from './terrain-tiles';
import { DEFAULT_TERRAIN_DETAIL, tileChannels, tileFragmentCode } from './terrain-world-material';
import {
  MASK_RANGE_M,
  MASK_TEXEL_M,
  bakeTownGround,
  squareOf,
  townGroundGlsl,
} from './town-ground';
import { townPavingOf } from './town-paving';
import { buildWaterBlocks, masonryVertices } from './water-surfaces';

const prop = (
  model: MapProp['model'],
  x: number,
  z: number,
  extra: Partial<MapProp> = {},
): MapProp => ({ model, x, z, rot: 0, scale: 1, ...extra });

const ground = {
  cols: 256,
  rows: 256,
  cellSize: 1,
  palette: ['cobble', 'sand'] as const,
  // A gravel path 2 m wide.
  cells: Uint8Array.from({ length: 256 * 256 }, (_, i) => (Math.abs((i % 256) - 110) < 1 ? 1 : 0)),
};
const TOWN: MapProp[] = [
  prop('town_wall', 150, 90, { width: 100 }),
  prop('town_wall', 100, 140, { width: 100, rot: Math.PI / 2 }),
  prop('town_wall', 200, 140, { width: 100, rot: Math.PI / 2 }),
  prop('town_gate', 150, 90, { width: 6 }),
  prop('fountain', 150, 140, { width: 5, depth: 5 }),
  prop('quay_wall', 150, 191.25, { width: 12 }),
  prop('town_house', 150, 120, { width: 30, depth: 10 }),
  prop('town_house', 175, 140, { width: 10, depth: 30 }),
  prop('temple', 120, 150, { width: 10, depth: 12 }),
  prop('bridge', 214, 140, { width: 24, depth: 7, style: 'stone_base' }),
];

describe('ground of the town', () => {
  const paving = townPavingOf(TOWN)!;
  const mask = bakeTownGround(paving, ground, TOWN);
  const at = (x: number, z: number, channel: number): number => {
    const col = Math.floor((x - mask.x0) / MASK_TEXEL_M);
    const row = Math.floor((z - mask.z0) / MASK_TEXEL_M);
    const value = mask.data[(row * mask.cols + col) * 4 + channel]!;
    return ((value - 128) * MASK_RANGE_M) / 128;
  };

  it('measures the square between the house fronts around the fountain', () => {
    const square = squareOf(paving, TOWN);
    expect(Math.abs(square.z0 - 125)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(square.x1 - 170)).toBeLessThanOrEqual(0.5);
    expect(at(160, 135, 3)).toBeGreaterThan(1);
    expect(at(160, 115, 3)).toBeLessThan(0);
  });

  it('tells lanes, the strip along the walls and main streets apart', () => {
    expect(at(150, 100, 0)).toBeLessThan(0); // the street from the gate
    expect(at(185, 110, 0)).toBeGreaterThan(2);
    expect(at(185, 110, 1)).toBeLessThan(0);
    expect(at(195, 110, 1)).toBeGreaterThan(2);
    expect(at(195, 185, 0)).toBeLessThan(0); // the quay
    expect(at(205, 110, 0)).toBeLessThan(0); // outside
  });

  it('knows the gravel paths and the paving before the bridge', () => {
    expect(at(110, 130, 2)).toBeGreaterThan(0);
    expect(at(113, 130, 2)).toBeLessThan(-1);
    expect(at(230, 140, 3)).toBeGreaterThan(0);
    expect(at(240, 140, 3)).toBeLessThan(0);
    expect(mask.ways).toHaveLength(1);
  });

  it('reaches the shader only with the mask', () => {
    const plan = planTerrainChannels(null);
    const channels = tileChannels(plan, [], DEFAULT_TERRAIN_DETAIL, 6, () => null);
    const layout = { layout: paving, channel: plan.channelOf.cobble };
    const code = (town: Parameters<typeof tileFragmentCode>[5]) =>
      tileFragmentCode(channels, DEFAULT_TERRAIN_DETAIL, plan.channelOf.rock, layout, null, town);
    expect(code(null)).not.toContain('terrainPuddle');
    expect(code(mask)).toContain(townGroundGlsl(mask));
  });
});

describe('water at the quay', () => {
  const heights = createTerrainHeights(coastScene());
  const sea = seaFieldOf(heights.ground)!;
  const stride = COAST.width + 1;

  it('takes masonry for a wall and a beach for a bank', () => {
    const masonry = masonryVertices(heights, sea);
    expect(masonry[COAST.shoreZ * stride + 70]).toBe(1);
    expect(masonry[COAST.shoreZ * stride + 78]).toBe(1); // the corner of quay and pier
    expect(masonry[COAST.shoreZ * stride + 30]).toBe(0);
    expect(masonry[(COAST.shoreZ + 10) * stride + 70]).toBe(0);
  });

  it('runs on under the stone with its full depth', () => {
    const level = seaLevelOf(heights.waterLevelAt, heights.ground, sea.openings);
    let corner = 0;
    let under = 0;
    for (const { positions, depths } of buildWaterBlocks(heights, 256, sea)) {
      for (let v = 0; v < depths.length; v++) {
        const [x, y, z] = [positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!];
        if (x === 78 && z === COAST.shoreZ) corner = depths[v]!;
        if (x === 70 && z === COAST.shoreZ - 1) under = depths[v]!;
        if (x > 64 && x < 96 && z >= COAST.shoreZ && z < 100) expect(y).toBeCloseTo(level, 5);
      }
    }
    expect(corner).toBeGreaterThan(0.5);
    expect(under).toBeGreaterThan(0.5);
  });
});
