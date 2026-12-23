import { describe, expect, it } from 'vitest';
import {
  CROP_ACROSS,
  CROP_CYCLE,
  CROP_FURLONG_M,
  CROP_KINDS,
  CROP_SHIFT_M,
  CROP_STRIP_M,
  cropAt,
} from './crops';

/** World point in the middle of furlong `k` of strip `i`. */
const middle = (i: number, k: number): [number, number] => {
  const across = (i + 0.5) * CROP_STRIP_M;
  const along = (k + 0.5) * CROP_FURLONG_M - i * CROP_SHIFT_M;
  const [ax, az] = CROP_ACROSS;
  return [across * ax + along * az, across * az - along * ax];
};

describe('strips of the fields (M6.3)', () => {
  it('gives neighbouring strips different crops and uses every crop', () => {
    const seen = new Set<string>();
    for (let i = -7; i < 8; i++) {
      for (let k = -3; k < 4; k++) {
        const { kind } = cropAt(...middle(i, k));
        seen.add(kind);
        expect(cropAt(...middle(i + 1, k)).kind, `${i}/${k}`).not.toBe(
          CROP_CYCLE.filter((entry) => entry === kind).length > 1 ? 'none' : kind,
        );
      }
    }
    expect([...seen].sort()).toEqual([...CROP_KINDS].sort());
  });

  it('measures the distance to the border of its furlong', () => {
    const [x, z] = middle(3, 1);
    expect(cropAt(x, z).inset).toBeCloseTo(CROP_STRIP_M / 2, 1);
    const [ax, az] = CROP_ACROSS;
    const edge = CROP_STRIP_M / 2 - 0.2;
    expect(cropAt(x + ax * edge, z + az * edge).inset).toBeCloseTo(0.2, 1);
  });
});
