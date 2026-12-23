import { describe, expect, it } from 'vitest';
import { besideBox, freeBox, overlapOf, type LabelBox } from './atlas-label-layout';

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

  it('touching edges are no overlap', () => {
    expect(overlapOf(sign, { x: 112, y: 100, hw: 6, hh: 6 })).toBe(0);
  });
});
