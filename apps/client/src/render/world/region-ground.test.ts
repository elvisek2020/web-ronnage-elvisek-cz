/** M6.4: ground of Slaniska and Vraní útesy. */
import type { Biome } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { GROUND_COLORS } from './ground-palette';
import {
  REGIONS_FROM_Z,
  REGION_COLORS,
  REGION_FIELD_GLSL,
  regionGroundGlsl,
  regionShare,
} from './region-ground';
import { DEFAULT_TERRAIN_DETAIL, tileChannels, tileFragmentCode } from './terrain-world-material';
import { planTerrainChannels } from './terrain-tiles';

const luma = (hex: number): number =>
  0.2126 * ((hex >> 16) & 255) + 0.7152 * ((hex >> 8) & 255) + 0.0722 * (hex & 255);

describe('regions beside Kotvín (M6.4)', () => {
  const biomeAt = (x: number): Biome =>
    x < 326 ? 'salt_flats' : x > 750 ? 'crow_cliffs' : 'harbor_vale';

  it('come in softly over their border and leave the old land and the port alone', () => {
    const at = (x: number, z: number) => ({
      ...regionShare(biomeAt, x, z, { flats: 0, cliffs: 0, coast: 0 }),
    });
    expect(at(100, 1300).flats).toBeCloseTo(1, 5);
    expect(at(900, 1300).cliffs).toBeCloseTo(1, 5);
    const port = at(510, 1300);
    expect([port.flats, port.cliffs]).toEqual([0, 0]);
    expect(port.coast).toBeCloseTo(1, 5);
    expect(at(100, REGIONS_FROM_Z - 1)).toEqual({ flats: 0, cliffs: 0, coast: 0 });
    let before = 1;
    for (let x = 300; x <= 350; x += 1) {
      const { flats } = at(x, 1300);
      expect(flats).toBeLessThanOrEqual(before + 1e-9);
      expect(before - flats).toBeLessThanOrEqual(0.36);
      before = flats;
    }
    expect(before).toBe(0);
  });

  it('bleaches the flats and darkens the basalt', () => {
    expect(luma(REGION_COLORS.flats.mud!)).toBeGreaterThan(luma(GROUND_COLORS.mud) + 25);
    expect(luma(REGION_COLORS.flats.sand!) - luma(REGION_COLORS.flats.mud!)).toBeLessThan(
      luma(GROUND_COLORS.sand) - luma(GROUND_COLORS.mud),
    );
    expect(luma(REGION_COLORS.cliffs.rock!)).toBeLessThan(luma(GROUND_COLORS.rock));
    // The shader tells basalt from the other ground by its blue, salt by how much blue there is.
    const rock = REGION_COLORS.cliffs.rock!;
    expect(rock & 255).toBeGreaterThan((rock >> 16) & 255);
    expect(REGION_COLORS.flats.salt! & 255).toBeGreaterThan(200);
    expect(REGION_COLORS.flats.sand! & 255).toBeLessThan(165);
  });

  it('is part of the tile shader of a zone with a coast only', () => {
    const plan = planTerrainChannels(null);
    const channels = tileChannels(plan, [], DEFAULT_TERRAIN_DETAIL, 6, () => null);
    const code = (coast: Parameters<typeof tileFragmentCode>[4]) =>
      tileFragmentCode(channels, DEFAULT_TERRAIN_DETAIL, plan.channelOf.rock, null, coast);
    expect(code(null)).not.toContain('wRegion');
    expect(code([])).toContain('wRegionRock');
    expect(code([])).toContain('terrainFilm');
    expect(REGION_FIELD_GLSL).toContain('vec2 wRegion(');
    expect(regionGroundGlsl(null)).toContain('const float flatWorks = 0.0;');
    expect(regionGroundGlsl({ x0: 53.5, z0: 1258, x1: 142, z1: 1323 })).toContain('53.5');
  });
});
