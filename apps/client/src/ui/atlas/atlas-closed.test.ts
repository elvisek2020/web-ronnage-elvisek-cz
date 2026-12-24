import { GROUND_TYPES, encodeGroundRuns, type ZoneScene } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { closedLandOf, insideSheet, openSeaOf, outerCoast, peakFits } from './atlas-closed';

/** 256 × 384 m at 1 m: a closed slice (rock) west of x 120 south of z 256, a rocky hill in the north. */
function scene(depth: number): ZoneScene {
  const palette = [...GROUND_TYPES];
  const [grass, rock] = [palette.indexOf('grass'), palette.indexOf('rock')];
  const cells = Array.from({ length: 256 * depth }, (_, i) => (i % 256 < 120 ? rock : grass));
  return {
    id: 'map.closed',
    source: 'closed.tmj',
    width_m: 256,
    depth_m: depth,
    ground: { cell_size_m: 1, cols: 256, rows: depth, palette, runs: encodeGroundRuns(cells) },
    spawns: [],
    areas: [],
    props: [],
  };
}

describe('closed slices of the atlas (M6.3)', () => {
  it('turns bare rock south of the old square into parchment, fading towards open land', () => {
    const closed = closedLandOf(scene(384))!;
    expect(closed(40, 340)).toBe(1);
    expect(closed(116, 340)).toBe(0);
    expect(closed(200, 340)).toBe(0);
    const middle = closed(92, 340);
    expect(middle).toBeGreaterThan(0);
    expect(middle).toBeLessThan(1);
    // The rocks of the old regions keep their painted relief.
    expect(closed(40, 100)).toBe(0);
  });

  it('is nothing on a square map', () => {
    expect(closedLandOf(scene(256))).toBeNull();
  });
});

describe('open sea below the sheet (M6.3)', () => {
  const edge = (wet: (col: number) => boolean): ZoneScene => {
    const base = scene(384);
    const { palette } = base.ground;
    const [grass, water] = [palette.indexOf('grass'), palette.indexOf('water')];
    const cells = Array.from({ length: 256 * 384 }, (_, i) =>
      i >= 383 * 256 && wet(i % 256) ? water : grass,
    );
    return { ...base, ground: { ...base.ground, runs: encodeGroundRuns(cells) } };
  };

  it('is the longest run of water at the southern edge; a river is none', () => {
    expect(openSeaOf(edge((c) => (c >= 4 && c < 24) || (c >= 40 && c < 200)))).toEqual({
      from: 40,
      to: 200,
      shore: { from: 1, to: 1 },
    });
    expect(openSeaOf(edge((c) => c >= 100 && c < 130))).toBeNull();
    expect(openSeaOf(edge(() => false))).toBeNull();
  });
});

describe('the edges of the sheet (M6.3)', () => {
  it('lets the sea go on round the capes from nothing at the bay', () => {
    for (const side of [-1, 1] as const) {
      expect(outerCoast(0, side)).toBe(0);
      expect(outerCoast(20, side)).toBeLessThan(12);
      expect(outerCoast(400, side)).toBeGreaterThan(60);
      expect(outerCoast(400, side)).toBeLessThan(95);
    }
  });

  it('starts where the shore leaves the sheet (M6.4)', () => {
    for (const side of [-1, 1] as const) {
      expect(outerCoast(0, side, 26)).toBe(26);
      expect(Math.abs(outerCoast(4, side, 26) - 26)).toBeLessThan(2);
      expect(outerCoast(400, side, 26)).toBeGreaterThan(60);
    }
  });

  it('keeps a name on the land, one that is wider than it where it was', () => {
    const land = { x: 300, w: 400 };
    expect(insideSheet(320, 100, land, 20)).toBe(420);
    expect(insideSheet(690, 100, land, 20)).toBe(580);
    expect(insideSheet(500, 100, land, 20)).toBe(500);
    expect(insideSheet(320, 300, land, 20)).toBe(320);
  });
});

describe('peaks of the map border (M6.3)', () => {
  const vp = { width: 1000, height: 800 };
  const sheet = { x: 300, y: 100, w: 400, h: 650 };

  it('stand beside the sheet as a whole', () => {
    expect(peakFits(200, 400, 40, sheet, vp)).toBe(true);
    expect(peakFits(290, 400, 40, sheet, vp)).toBe(false); // half under the sheet
    expect(peakFits(500, 60, 40, sheet, vp)).toBe(true);
    expect(peakFits(500, 120, 40, sheet, vp)).toBe(false);
  });

  it('are left out in a strip too narrow for them', () => {
    expect(peakFits(500, 798, 46, sheet, vp)).toBe(false);
    expect(peakFits(500, 798, 40, { ...sheet, h: 580 }, vp)).toBe(true);
    expect(peakFits(20, 400, 40, { ...sheet, x: 60 }, vp)).toBe(false);
  });
});
