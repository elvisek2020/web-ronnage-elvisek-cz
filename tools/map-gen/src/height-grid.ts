/**
 * Primitives of the height field of the old land (M6.2, split out of ./heights in M4.17): the mutable
 * sample grid, profiles along polylines, the clamp cone and the signed distances to the lake and the rim.
 */
import { lerp, pointAt, polylineLength, smoothstep } from './canvas';
import { type Point } from './layout';
import { fbm, hashInts, valueNoise } from './random';
import { LAKE, RIM, VALLEY, WORLD_SIZE_M } from './world-layout';

export const HEIGHT_SPACING_M = 4;
export const HEIGHT_SAMPLES = WORLD_SIZE_M / HEIGHT_SPACING_M + 1;
/** Slope of the terrain cones beside roads, rivers and the lake shore. */
const CONE = 0.12;

/** Mutable field of raw heights (metres). */
export class HeightGrid {
  readonly n = HEIGHT_SAMPLES;
  readonly h = new Float64Array(HEIGHT_SAMPLES * HEIGHT_SAMPLES);

  get(i: number, j: number): number {
    return this.h[j * this.n + i] as number;
  }

  set(i: number, j: number, value: number): void {
    this.h[j * this.n + i] = value;
  }

  /** Bilinear height at (x, z), clamped to the field. */
  at(x: number, z: number): number {
    const n = this.n;
    const fx = Math.min(Math.max(x / HEIGHT_SPACING_M, 0), n - 1);
    const fz = Math.min(Math.max(z / HEIGHT_SPACING_M, 0), n - 1);
    const i0 = Math.min(Math.floor(fx), n - 2);
    const j0 = Math.min(Math.floor(fz), n - 2);
    const tx = fx - i0;
    const tz = fz - j0;
    const top = this.get(i0, j0) * (1 - tx) + this.get(i0 + 1, j0) * tx;
    const bottom = this.get(i0, j0 + 1) * (1 - tx) + this.get(i0 + 1, j0 + 1) * tx;
    return top * (1 - tz) + bottom * tz;
  }

  /** Calls fn(i, j, x, z) for every sample within the box (metres). */
  forBox(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    fn: (i: number, j: number, x: number, z: number) => void,
  ): void {
    const i0 = Math.max(0, Math.floor(x0 / HEIGHT_SPACING_M));
    const i1 = Math.min(this.n - 1, Math.ceil(x1 / HEIGHT_SPACING_M));
    const j0 = Math.max(0, Math.floor(z0 / HEIGHT_SPACING_M));
    const j1 = Math.min(this.n - 1, Math.ceil(z1 / HEIGHT_SPACING_M));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) fn(i, j, i * HEIGHT_SPACING_M, j * HEIGHT_SPACING_M);
    }
  }

  forAll(fn: (i: number, j: number, x: number, z: number) => void): void {
    this.forBox(0, 0, WORLD_SIZE_M, WORLD_SIZE_M, fn);
  }
}

/** Largest g-Lipschitz function ≤ values (a road in a cutting). */
export function gradeLimitBelow(values: readonly number[], step: number, grade: number): number[] {
  const up = values.slice();
  const delta = grade * step;
  for (let k = 1; k < up.length; k++)
    up[k] = Math.min(up[k] as number, (up[k - 1] as number) + delta);
  for (let k = up.length - 2; k >= 0; k--)
    up[k] = Math.min(up[k] as number, (up[k + 1] as number) + delta);
  return up;
}

/** Largest g-Lipschitz function ≤ values and smallest ≥ values, averaged (also g-Lipschitz). */
export function gradeLimit(values: readonly number[], step: number, grade: number): number[] {
  const n = values.length;
  const up = values.slice();
  const low = values.slice();
  const delta = grade * step;
  for (let k = 1; k < n; k++) {
    up[k] = Math.min(up[k] as number, (up[k - 1] as number) + delta);
    low[k] = Math.max(low[k] as number, (low[k - 1] as number) - delta);
  }
  for (let k = n - 2; k >= 0; k--) {
    up[k] = Math.min(up[k] as number, (up[k + 1] as number) + delta);
    low[k] = Math.max(low[k] as number, (low[k + 1] as number) - delta);
  }
  return up.map((value, k) => (value + (low[k] as number)) / 2);
}

/** Profile sampled every `step` metres along a polyline (index k at arc length k * step). */
export interface Profile {
  step: number;
  values: number[];
}

export function profileAt(profile: Profile, s: number): number {
  const f = Math.max(0, s / profile.step);
  const k = Math.min(Math.floor(f), profile.values.length - 1);
  const next = Math.min(k + 1, profile.values.length - 1);
  return lerp(profile.values[k] as number, profile.values[next] as number, f - k);
}

export function sampleAlong(
  points: readonly Point[],
  step: number,
  fn: (p: Point) => number,
): number[] {
  const length = polylineLength(points);
  const count = Math.max(2, Math.ceil(length / step) + 1);
  const values: number[] = [];
  for (let k = 0; k < count; k++) values.push(fn(pointAt(points, Math.min(length, k * step))));
  return values;
}

/**
 * Pulls the terrain near a feature towards `target`: exactly `target` within `core`, then within
 * a cone of slope `cone`, easing back to the untouched terrain from `core + fade * (cut - core)`
 * to `cut`. Long cones fade over half their reach so no step appears where the clamp ends.
 */
export function coneClamp(
  h: number,
  target: number,
  d: number,
  core: number,
  cut: number,
  cone = CONE,
  fade = 0.45,
): number {
  if (d <= core) return target;
  if (d >= cut) return h;
  const allowance = cone * (d - core);
  const clamped = Math.min(Math.max(h, target - allowance), target + allowance);
  const fadeStart = core + (cut - core) * fade;
  if (d <= fadeStart) return clamped;
  return lerp(clamped, h, smoothstep((d - fadeStart) / (cut - fadeStart)));
}

/** Signed distance to the lake shore (negative inside the water). */
export function lakeDistance(x: number, z: number): number {
  const dx = (x - LAKE.x) / LAKE.rx;
  const dz = (z - LAKE.z) / LAKE.rz;
  const e = Math.sqrt(dx * dx + dz * dz);
  const r = Math.hypot(x - LAKE.x, z - LAKE.z);
  if (e === 0) return -Math.min(LAKE.rx, LAKE.rz);
  return (1 - 1 / e) * r;
}

/** Marsh pool noise (shared by the heights and the painter: pools sit in shallow basins). */
export function marshPoolNoise(seed: number, x: number, z: number): number {
  return fbm(hashInts(seed, 512), x, z, 21);
}
/** Pools: water above this noise value, a mud rim above MARSH_POOL_RIM. */
export const MARSH_POOL_WATER = 0.64;
export const MARSH_POOL_RIM = 0.6;

/** The rim is nowhere thinner than this (m): nobody stands at the edge of the world. */
const RIM_LEAST_M = 5;
/** Stretches of the edges that keep their rim: Orlí římsa, the cliff of Bílá stužka, the south from the outflow of the Mlžná on. */
const RIM_KEPT: Readonly<Record<'n' | 'e' | 'w', readonly (readonly [number, number])[]>> = {
  n: [],
  e: [
    [310, 390],
    [436, 504],
    [844, Infinity],
  ],
  w: [[740, Infinity]],
};

/** Width of the world rim band at a point of an edge (M6.2 §3.3 step 5); `whole` = without its bays. */
export function rimWidth(
  edge: 'n' | 'e' | 'w',
  along: number,
  seed: number,
  whole = false,
): number {
  const noise = valueNoise(hashInts(seed, 71, edge.charCodeAt(0)), along, 0, 90);
  let width = RIM.minWidth + (RIM.maxWidth - RIM.minWidth) * noise;
  if (edge === 'e' && along > 326 && along < 374) width = Math.min(width, 15); // Orlí římsa
  if (edge === 'e' && along > 446 && along < 494) width = 30; // Bílá stužka cliff
  if (edge === 'w' && along > 856 && along < 936) width = Math.min(width, 22); // Liščí doupě
  // Bays (only ever inwards: no open ground closes), so its foot is no line. It starts thin where the valley ends.
  let bays = 1;
  for (const [from, to] of RIM_KEPT[edge])
    bays = Math.min(bays, smoothstep(Math.max(from - along, along - to) / 30));
  if (whole || bays === 0) return width;
  const n = (k: number, scale: number) =>
    valueNoise(hashInts(seed, 74 + k, edge.charCodeAt(0)), along, 0, scale);
  const bay = 0.85 * smoothstep((n(0, 44) - 0.34) / 0.42);
  const thin = RIM_LEAST_M + (width - RIM_LEAST_M) * (1 - bay) * (0.55 + 0.45 * n(1, 13));
  const start = edge === 'e' ? 1 : lerp(0.3, 1, smoothstep((along - 256) / 60));
  return Math.min(width, lerp(width, thin, bays) * start);
}

/** Which world edges have a rim at (x, z) (the valley window has none) and the band distance. */
export function rimDepth(x: number, z: number, seed: number, whole = false): number {
  // Returns how deep inside the rim band the point lies (> 0 inside, ≤ 0 outside the band).
  let depth = -Infinity;
  const consider = (edge: 'n' | 'e' | 'w', d: number, along: number) => {
    depth = Math.max(depth, rimWidth(edge, along, seed, whole) - d);
  };
  if (x >= VALLEY.x1) consider('n', z, x);
  if (z >= VALLEY.z1) consider('w', x, z);
  consider('e', WORLD_SIZE_M - x, z);
  // M6.4: no rim in the south any more, the land goes on through Hraniční vrchy (./border-hills).
  return depth;
}

export interface RiverProfile {
  id: string;
  points: readonly Point[];
  profile: Profile;
  halfWidth: (s: number) => number;
  length: number;
  /** Upper course between mountains (m, `River.gorgeM`). */
  gorge: number;
  /** The river ends in the lake (its mouth widens, the basin is not banked up). */
  intoLake: boolean;
}
