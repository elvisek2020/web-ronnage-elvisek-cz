/**
 * M6.3 outlines of the southern coast (docs/milestones/M6.3.md §4.2, ADR 0052): the organic lines
 * the heights (./south-heights) and the painters (./south, ./south-land) share. The plan of
 * ./south-layout is drawn with straight segments; here it gets its natural edge. Pure functions of
 * the seed with their own random streams (`hashInts(seed, 900 + k)`), never a draw of an old one.
 */
import { clamp01, lerp, nearestOnPolyline, polylineLength, smoothstep } from './canvas';
import type { Point } from './layout';
import { hashInts, valueNoise } from './random';
import {
  COAST,
  coastZ,
  LANDSLIDE_Z,
  RIVER_STRIBRNICE,
  SLICE_C_MAX_X,
  SLICE_C_MIN_X,
  SOUTH_Z0,
  ZONE_DEPTH_M,
} from './south-layout';

/** Independent streams of the coast (`hashInts(seed, 900 + k)`). */
export const southSeed = (seed: number, k: number): number => hashInts(seed, 900 + k);

/** The quay is straight: no coast noise between these x (m), easing in over `COAST_EASE_M`. */
const STRAIGHT_COAST: readonly [number, number] = [428, 628];
const COAST_EASE_M = 24;

export interface SouthShape {
  /** z of the shore at x (land to the north), ∞ where the land reaches the edge of the zone. */
  coast(x: number): number;
  /** Signed distance to the shore (m, > 0 on land). */
  coastDistance(x: number, z: number): number;
  /** Nothing is walkable west of `west(z)` and east of `east(z)` (closed slices, §4.2.6). */
  west(z: number): number;
  east(z: number): number;
  /** Foot of the old rim's southern face (z ≈ 1050–1100). */
  ridgeFoot(x: number): number;
  /** Stříbrnice at (x, z): distance to its (wobbling) centre line, half width, arc length share. */
  river(x: number, z: number): { distance: number; half: number; t: number };
}

export function southShape(seed: number): SouthShape {
  const coastNoise = southSeed(seed, 1);
  const edgeNoise = southSeed(seed, 2);
  const footNoise = southSeed(seed, 3);
  const riverNoise = southSeed(seed, 4);
  const wave = (s: number, at: number, scale: number) => 2 * valueNoise(s, at, 0, scale) - 1;

  const coast = (x: number): number => {
    const base = coastZ(x);
    if (!Number.isFinite(base)) return base;
    const off = Math.max(STRAIGHT_COAST[0] - x, x - STRAIGHT_COAST[1], 0);
    // The lighthouse headland keeps its rock: less noise there.
    const calm = x > 684 && x < 742 ? 0.35 : 1;
    const ease = smoothstep(off / COAST_EASE_M) * calm;
    return base + ease * (6.5 * wave(coastNoise, x, 37) + 2 * wave(coastNoise + 1, x, 11));
  };
  const shore: Point[] = [];
  const first = COAST[0] as Point;
  const last = COAST[COAST.length - 1] as Point;
  shore.push({ x: first.x, z: ZONE_DEPTH_M + 40 });
  for (let x = first.x; x <= last.x; x += 4) shore.push({ x, z: coast(x) });
  shore.push({ x: last.x, z: ZONE_DEPTH_M + 40 });

  const riverLength = polylineLength(RIVER_STRIBRNICE.points);
  const [half0, half1] = RIVER_STRIBRNICE.halfWidthM;

  return {
    coast,
    coastDistance(x, z) {
      const { distance } = nearestOnPolyline(shore, x, z);
      return z > coast(x) ? -distance : distance;
    },
    west(z) {
      // The landslide that ends the salt road reaches out of the mountain foot.
      const slide = 20 * Math.max(0, 1 - ((z - LANDSLIDE_Z) / 17) ** 2);
      const wander = 5 + 4 * wave(edgeNoise, z, 46) + 1.5 * wave(edgeNoise + 1, z, 13);
      return SLICE_C_MIN_X + Math.max(0, wander) + slide;
    },
    east(z) {
      const wander = 6 + 5 * wave(edgeNoise + 2, z, 46) + 1.5 * wave(edgeNoise + 3, z, 13);
      return SLICE_C_MAX_X - Math.max(0, wander);
    },
    ridgeFoot(x) {
      // Scree fans of the buttresses reach farther out, but not into the pass or the falls.
      const calm = smoothstep((Math.min(Math.abs(x - 506), Math.abs(x - 640)) - 22) / 26);
      const fan = (17 + 14 * Math.max(0, wave(footNoise + 2, x, 41))) * calm;
      return SOUTH_Z0 + 36 + fan + 11 * wave(footNoise, x, 52) + 4 * wave(footNoise + 1, x, 17);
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
