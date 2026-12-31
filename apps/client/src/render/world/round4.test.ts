import { BoxGeometry, Matrix4, MeshBasicMaterial, Vector2 } from 'three';
import { describe, expect, it } from 'vitest';
import { hillsScene } from '../scene-fixture';
import { fakeAtmosphereUniforms } from './fake-uniforms';
import { lightPoolGeometry } from './light-pools';
import { WINDOW_GLASS_MASK, nightGlowMaterial, WINDOW_GLOW } from './night-glow';
import {
  HOUSE_DECOR_SLOTS,
  HOUSE_FREE_DECOR,
  WELL_DRESSING_SLOTS,
  houseDecor,
  wellDressing,
} from './prop-placement';
import { createNearCircles, farShare } from './plant-forms';
import { IMPOSTOR_MID_M, keepShare, sectorBand } from './scatter-layer';
import { createTerrainHeights } from './terrain-heights';
import { shoreWetness } from './terrain-tiles';
import {
  IMPOSTOR_KIND_ROWS,
  IMPOSTOR_ROWS,
  IMPOSTOR_ROWS_PER_KIND,
  createImpostorAtlas,
  impostorFrame,
  impostorGeometry,
  impostorViewAngle,
} from './tree-impostors';

const quality = {
  propModels: true,
  propViewM: 420,
  treeLodDistanceM: 38,
  vegetationDensity: 1,
  vegetationWind: true,
  fogFar: 700,
};

describe('round 4 tree impostors (M6.2 §18.6)', () => {
  it('has a row block for every kind of tree, the low plants share the last one (M6.3)', () => {
    const rows = Object.values(IMPOSTOR_KIND_ROWS);
    expect(new Set(rows).size).toBe(rows.length);
    // The shader tells low plants from trees by the row: two bushes, then the reeds.
    expect(IMPOSTOR_KIND_ROWS.bush).toBe(IMPOSTOR_ROWS - IMPOSTOR_ROWS_PER_KIND);
    expect(IMPOSTOR_KIND_ROWS.reeds).toBe(IMPOSTOR_ROWS - 1);
  });

  it('frames a variant around its pivot with a margin', () => {
    const geometry = new BoxGeometry(2, 6, 1).translate(0.5, 3, 0);
    const frame = impostorFrame({
      parts: [{ geometry, material: new MeshBasicMaterial(), matrix: new Matrix4() }],
      fit: new Matrix4().makeScale(2, 2, 2),
    });
    // Largest horizontal radius from the pivot: (0.5 + 1) × 2 = 3, plus the margin.
    expect(frame.halfWidth).toBeGreaterThan(3);
    expect(frame.halfWidth).toBeLessThan(3.4);
    expect(frame.height).toBeGreaterThan(12);
    expect(frame.minY).toBeLessThan(0);
  });

  it('builds one quad per tree whose bounds cover the whole tree', () => {
    const variant = { row: 3, halfWidth: 2, height: 8, minY: -0.2 };
    const geometry = impostorGeometry([
      { x: 10, y: 1, z: 20, yaw: 0.4, scale: 1.5, shade: 0.9, drop: 0, rank: 0, variant },
      { x: 30, y: 2, z: 20, yaw: 1.4, scale: 1, shade: 1, drop: 0.3, rank: 0.7, variant },
    ])!;
    expect(geometry.getAttribute('position').count).toBe(8);
    expect(geometry.index!.count).toBe(12);
    expect(geometry.getAttribute('impData').getX(0)).toBeCloseTo(3);
    expect(geometry.getAttribute('impData').getW(0)).toBe(3);
    expect(geometry.getAttribute('impPlant').getY(4)).toBeCloseTo(0.3);
    expect(geometry.getAttribute('impPlant').getZ(4)).toBeCloseTo(0.7);
    expect(geometry.boundingSphere!.radius).toBeGreaterThan(12);
    expect(impostorGeometry([])).toBeNull();
  });

  it('reserves disjoint row blocks per kind and needs a renderer', () => {
    const rows = Object.entries(IMPOSTOR_KIND_ROWS)
      .filter(([kind]) => kind !== 'reeds')
      .map(([, row]) => row)
      .sort((a, b) => a - b);
    rows.forEach((row, i) => {
      if (i > 0)
        expect(row - (rows[i - 1] as number)).toBeGreaterThanOrEqual(IMPOSTOR_ROWS_PER_KIND);
      expect(row + IMPOSTOR_ROWS_PER_KIND).toBeLessThanOrEqual(IMPOSTOR_ROWS);
    });
    expect(impostorViewAngle(2)).toBeCloseTo(Math.PI / 2);
    const look = {
      uniforms: fakeAtmosphereUniforms(),
      circles: createNearCircles(),
      thin: { value: new Vector2(1, 420) },
    };
    expect(createImpostorAtlas(null, look)).toBeNull();
  });

  it('draws the same plants in both bands: nothing changes for a whole sector at once', () => {
    // Until December 2026 the mid band ended right behind the near circle and 5 to 33 % of a sector went at once.
    expect(sectorBand(IMPOSTOR_MID_M - 30, quality, true)).toBe('mid');
    expect(sectorBand(IMPOSTOR_MID_M + 30, quality, true)).toBe('far');
    expect(sectorBand(450, quality, true)).toBe('shell');
    // Impostors keep more trees than the procedural blobs do.
    expect(farShare(300, false, 1, quality.propViewM)).toBeGreaterThan(keepShare(300, quality));
  });
});

describe('round 4 night lights and town dressing', () => {
  it('builds one ground quad per light pool', () => {
    const geometry = lightPoolGeometry([
      { x: 1, y: 2, z: 3, radius: 4, strength: 1 },
      { x: 9, y: 2, z: 3, radius: 5, strength: 0.5 },
    ])!;
    expect(geometry.getAttribute('position').count).toBe(8);
    expect(geometry.getAttribute('poolStrength').getX(4)).toBe(0.5);
    expect(lightPoolGeometry([])).toBeNull();
  });

  it('masks the window glow to the glass', () => {
    const source = new MeshBasicMaterial();
    const glowing = nightGlowMaterial(source, WINDOW_GLOW, 1, WINDOW_GLASS_MASK);
    expect(glowing).not.toBe(source);
    expect(glowing.customProgramCacheKey()).toContain('mask');
    expect(WINDOW_GLASS_MASK.glassAlbedo).toBeLessThan(WINDOW_GLASS_MASK.frameAlbedo);
  });

  it('dresses houses and wells deterministically', () => {
    const house = { model: 'house' as const, x: 50, z: 60, rot: 0, scale: 1, width: 10, depth: 8 };
    const spots = Array.from({ length: 40 }, (_, i) => houseDecor(house, i)).flat();
    for (const slot of ['bench', 'wagon', 'produce'] as const) {
      expect(HOUSE_DECOR_SLOTS).toContain(slot);
      expect(spots.some((spot) => spot.slot === slot)).toBe(true);
    }
    expect(HOUSE_FREE_DECOR.has('wagon')).toBe(true);
    expect(houseDecor(house, 7)).toEqual(houseDecor(house, 7));
    const well = wellDressing(3, 2, 2);
    expect(well.filter((spot) => spot.slot === 'bench')).toHaveLength(3);
    expect(well.filter((spot) => spot.slot === 'lamp')).toHaveLength(4);
    for (const spot of well) {
      expect(WELL_DRESSING_SLOTS).toContain(spot.slot);
      expect(Math.hypot(spot.x, spot.z)).toBeGreaterThan(2);
    }
  });

  it('wets the ground right above a waterline only', () => {
    const heights = createTerrainHeights(hillsScene());
    const { cols, rows } = heights.ground;
    let wetSeen = false;
    for (let iz = 1; iz < rows && !wetSeen; iz += 3) {
      for (let ix = 1; ix < cols && !wetSeen; ix += 3) {
        const w = shoreWetness(heights, ix, iz, heights.groundAt(ix, iz));
        expect(w).toBeGreaterThanOrEqual(0);
        expect(w).toBeLessThanOrEqual(1);
        if (w > 0) wetSeen = true;
      }
    }
    // Far above every water level nothing is wet.
    expect(shoreWetness(heights, 10, 10, 500)).toBe(0);
  });
});
