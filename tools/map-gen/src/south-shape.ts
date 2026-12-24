/**
 * M6.3 outlines of the southern coast (docs/milestones/M6.3.md §4.2, M6.4.md §3, ADR 0052): the organic lines
 * the heights (./south-heights) and the painters (./south, ./south-land) share. The plan of
 * ./south-layout is drawn with straight segments; here it gets its natural edge. Pure functions of
 * the seed with their own random streams (`hashInts(seed, 900 + k)`), never a draw of an old one.
 */
import { clamp01, lerp, nearestOnPolyline, polylineLength, smoothstep } from './canvas';
import { rimWidth } from './height-grid';
import type { Point } from './layout';
import { hashInts, valueNoise } from './random';
import { coastZ, RIVER_STRIBRNICE, SOUTH_Z0, ZONE_WIDTH_M } from './south-layout';
import { inletDistance } from './west-tides';

/** Independent streams of the coast (`hashInts(seed, 900 + k)`). */
export const southSeed = (seed: number, k: number): number => hashInts(seed, 900 + k);

/** The quay is straight: no coast noise between these x (m), easing in over `COAST_EASE_M`. */
const STRAIGHT_COAST: readonly [number, number] = [428, 628];
const COAST_EASE_M = 24;

export interface SouthShape {
  /** z of the shore at x (land to the north). */
  coast(x: number): number;
  /** Signed distance to the shore, that of the inlets of Slaniska included (m, > 0 on land). */
  coastDistance(x: number, z: number): number;
  /**
   * How deep a point lies inside the mountains of the western and eastern edge (m, > 0 = closed): the rim of the old
   * land goes on to the sea, in bays and spurs.
   */
  rim(x: number, z: number): number;
  /** Stříbrnice at (x, z): distance to its (wobbling) centre line, half width, arc length share. */
  river(x: number, z: number): { distance: number; half: number; t: number };
}

export function southShape(seed: number): SouthShape {
  const coastNoise = southSeed(seed, 1);
  const edgeNoise = southSeed(seed, 2);
  const riverNoise = southSeed(seed, 4);
  const wave = (s: number, at: number, scale: number) => 2 * valueNoise(s, at, 0, scale) - 1;

  const coast = (x: number): number => {
    const base = coastZ(x);
    const off = Math.max(STRAIGHT_COAST[0] - x, x - STRAIGHT_COAST[1], 0);
    // The lighthouse headland keeps its rock: less noise there.
    const calm = x > 684 && x < 742 ? 0.35 : 1;
    const ease = smoothstep(off / COAST_EASE_M) * calm;
    return base + ease * (6.5 * wave(coastNoise, x, 37) + 2 * wave(coastNoise + 1, x, 11));
  };
  const shore: Point[] = [];
  for (let x = 0; x <= ZONE_WIDTH_M; x += 4) shore.push({ x, z: coast(x) });

  const riverLength = polylineLength(RIVER_STRIBRNICE.points);
  const [half0, half1] = RIVER_STRIBRNICE.halfWidthM;

  return {
    coast,
    coastDistance(x, z) {
      const { distance } = nearestOnPolyline(shore, x, z);
      if (z > coast(x)) return -distance;
      const inlet = inletDistance(x, z, seed);
      return inlet < 0 ? inlet : Math.min(distance, inlet);
    },
    rim(x, z) {
      const side = (edge: 'w' | 'e', d: number): number => {
        const near = rimWidth(edge, z, seed);
        const k = edge === 'w' ? 0 : 2;
        const wild = 15 + 12 * wave(edgeNoise + k, z, 58) + 5 * wave(edgeNoise + k + 1, z, 17);
        return lerp(near, Math.max(9, wild), smoothstep((z - SOUTH_Z0) / 50)) - d;
      };
      return Math.max(side('w', x), side('e', ZONE_WIDTH_M - x));
    },
    river(x, z) {
      // The course wobbles between the falls and the town and again below the bridge.
      const free = smoothstep((z - 1084) / 24) * (1 - smoothstep((z - 1262) / 24));
      const below = smoothstep((z - 1330) / 20);
      const dx = 4.5 * wave(riverNoise, z, 31) * Math.max(free, below * 0.7);
      const { distance, s } = nearestOnPolyline(RIVER_STRIBRNICE.points, x - dx, z);
      const t = clamp01(s / riverLength);
      const mouth = 1 + 1.1 * smoothstep((t - 0.9) / 0.1);
      const half = lerp(half0, half1, t) * mouth + 0.7 * wave(riverNoise + 1, z, 9) * free;
      return { distance, half, t };
    },
  };
}
