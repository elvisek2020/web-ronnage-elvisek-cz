import { describe, expect, it } from 'vitest';
import { RING_WIDTH_M, buildRingArrays, ringAmplitude, ringHeight, ridged } from './mountain-ring';

describe('mountain ring (M6.2 §10.4)', () => {
  it('is deterministic and higher to the north and west than to the south', () => {
    expect(ridged(3.3, 7.1)).toBe(ridged(3.3, 7.1));
    expect(ringAmplitude(0, -1)).toBeGreaterThan(ringAmplitude(0, 1) * 3);
    expect(ringAmplitude(-1, 0)).toBeGreaterThan(ringAmplitude(1, 0));
  });

  it('starts at the rim height and rises outwards', () => {
    expect(ringHeight(0, -1, 0, 40, 0, -1)).toBeLessThan(40);
    expect(ringHeight(500, -150, 150, 40, 0, -1)).toBeGreaterThan(100);
  });

  it('begins under the land inside the zone, also where the rim is thin (ADR 0094)', () => {
    // 30 m high at the edge, 0 five metres inside it.
    const thin = (x: number, z: number) =>
      30 * Math.max(0, 1 - Math.min(x, z, 1024 - x, 1024 - z) / 5);
    const { positions } = buildRingArrays(1024, 1024, thin);
    let inside = 0;
    for (let i = 0; i < positions.length; i += 3) {
      const [x, y, z] = [positions[i]!, positions[i + 1]!, positions[i + 2]!];
      if (Math.min(x, z, 1024 - x, 1024 - z) < 6) continue;
      inside++;
      expect(y, `${x}, ${z}`).toBeLessThan(0);
    }
    expect(inside).toBeGreaterThan(500);
  });

  it('spans the zone edge to 384 m beyond and lifts a cliff behind a backdrop waterfall', () => {
    const flat = buildRingArrays(1024, 1024, () => 30);
    let minX = Infinity;
    let maxX = -Infinity;
    for (let i = 0; i < flat.positions.length; i += 3) {
      minX = Math.min(minX, flat.positions[i]!);
      maxX = Math.max(maxX, flat.positions[i]!);
    }
    expect(minX).toBeLessThanOrEqual(-RING_WIDTH_M + 1);
    expect(maxX).toBeGreaterThanOrEqual(1024 + RING_WIDTH_M - 1);
    const fall = {
      model: 'waterfall' as const,
      x: 120,
      z: -20,
      rot: 0,
      scale: 1,
      width: 12,
      height: 80,
    };
    const cliff = buildRingArrays(1024, 1024, () => 0, [fall]);
    const near = (arrays: typeof flat) => {
      let best = -Infinity;
      for (let i = 0; i < arrays.positions.length; i += 3) {
        const d = Math.hypot(arrays.positions[i]! - 120, arrays.positions[i + 2]! + 30);
        if (d < 8) best = Math.max(best, arrays.positions[i + 1]!);
      }
      return best;
    };
    expect(near(cliff)).toBeGreaterThan(60);
  });
});
