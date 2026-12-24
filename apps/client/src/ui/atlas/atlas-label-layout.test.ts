import { describe, expect, it } from 'vitest';
import {
  atlasNameScale,
  besideBox,
  clearBox,
  freeBox,
  overlapOf,
  type LabelBox,
} from './atlas-label-layout';

const sign: LabelBox = { x: 100, y: 100, hw: 6, hh: 6 };
const size = { hw: 40, hh: 8 };

describe('atlas label layout (M6.3)', () => {
  it('puts a name beside its drawing, never on it', () => {
    for (const side of ['above', 'below', 'right', 'left'] as const) {
      expect(overlapOf(besideBox(sign, size, side), sign)).toBe(0);
    }
    expect(besideBox(sign, size, 'right').x).toBeGreaterThan(sign.x + 40);
    expect(besideBox(sign, size, 'above').y).toBeLessThan(sign.y);
  });

  it('takes the first free side, or the one that covers the least', () => {
    const sides = (['right', 'left', 'above'] as const).map((side) => besideBox(sign, size, side));
    expect(freeBox(sides, [])).toBe(sides[0]);
    const east: LabelBox = { x: 150, y: 100, hw: 30, hh: 10 };
    expect(freeBox(sides, [east])).toBe(sides[1]);
    const west: LabelBox = { x: 20, y: 100, hw: 8, hh: 3 };
    const north: LabelBox = { x: 100, y: 80, hw: 60, hh: 20 };
    expect(freeBox(sides, [east, west, north])).toBe(sides[1]);
  });

  it('leaves a name out when every side of its drawing is taken (M6.4)', () => {
    const sides = (['right', 'left'] as const).map((side) => besideBox(sign, size, side));
    expect(clearBox(sides, [])).toBe(sides[0]);
    const east: LabelBox = { x: 150, y: 100, hw: 30, hh: 10 };
    expect(clearBox(sides, [east])).toBe(sides[1]);
    // Maják Vraní oko beside Osada Podmajáčí on a map of 390 px.
    expect(clearBox(sides, [east, { x: 60, y: 104, hw: 30, hh: 8 }])).toBeNull();
  });

  it('writes the names as large as the sheet is wide (M6.4)', () => {
    expect(atlasNameScale(700)).toBe(1);
    expect(atlasNameScale(500)).toBeCloseTo(0.72, 2); // 1440 × 900
    expect(atlasNameScale(390)).toBe(0.66); // 1280 × 720: 10.6 px, the least one reads
  });

  it('touching edges are no overlap', () => {
    expect(overlapOf(sign, { x: 112, y: 100, hw: 6, hh: 6 })).toBe(0);
  });
});
