import { describe, expect, it } from 'vitest';
import { Polyline } from './polyline';

describe('Polyline', () => {
  const path = Polyline.fromFlat([0, 0, 4, 0, 4, 3])!;

  it('parses the flat wire format and rejects malformed input', () => {
    expect(path.length).toBeCloseTo(7);
    expect(path.end).toEqual({ x: 4, z: 3 });
    expect(Polyline.fromFlat([1, 2, 3])).toBeNull();
    expect(Polyline.fromFlat([])).toBeNull();
    expect(Polyline.fromFlat([0, Number.NaN])).toBeNull();
  });

  it('maps arc length to points (clamped)', () => {
    expect(path.pointAt(2)).toEqual({ x: 2, z: 0 });
    expect(path.pointAt(5)).toEqual({ x: 4, z: 1 });
    expect(path.pointAt(-1)).toEqual({ x: 0, z: 0 });
    expect(path.pointAt(100)).toEqual({ x: 4, z: 3 });
  });

  it('gives the walking heading per segment (atan2(dx, dz))', () => {
    expect(path.headingAt(1)).toBeCloseTo(Math.PI / 2);
    expect(path.headingAt(6)).toBeCloseTo(0);
    expect(Polyline.fromFlat([1, 1])!.headingAt(0)).toBeNull();
  });

  it('projects points onto the nearest segment, optionally limited in arc length', () => {
    expect(path.project(2, 1)).toEqual({ s: 2, distance: 1 });
    const corner = path.project(5, 2);
    expect(corner.s).toBeCloseTo(6);
    expect(corner.distance).toBeCloseTo(1);
    expect(path.project(5, 2, 3).s).toBeCloseTo(3);
  });
});
