/**
 * M6.4 (docs/milestones/M6.4.md §3.1): the form of a single hill: a gentle back anybody climbs and, on one side, a broken rock
 * face. Used by Hraniční vrchy (./border-hills) and the basalt steps of Vraní útesy (./east). Pure functions of the seed.
 *
 * Owner: W1.
 */
import { clamp01, lerp, smoothstep } from './canvas';
import type { Point } from './layout';
import { valueNoise } from './random';

export interface Hill {
  name: string;
  /** Crest line; one point = a knoll. */
  crest: readonly Point[];
  /** Height of the crest above the land (m). */
  height: number;
  /** The gentle side: distance from the crest to its foot (m). Below `WALK_SLOPE`, so everybody may climb it. */
  back: number;
  /** The steep side: where it looks (degrees, 0 = south (+z), 90 = east (+x)) and its width (m). None = gentle all round. */
  face?: { toward: number; width: number };
}

/** Nearest point of a crest and the distance to it. */
function toCrest({ crest }: Hill, x: number, z: number): { d: number; ux: number; uz: number } {
  let best = Infinity;
  let at = crest[0] as Point;
  for (let k = 0; k < Math.max(1, crest.length - 1); k++) {
    const a = crest[k] as Point;
    const b = crest[k + 1] ?? a;
    const [dx, dz] = [b.x - a.x, b.z - a.z];
    const length = dx * dx + dz * dz;
    const t = length === 0 ? 0 : clamp01(((x - a.x) * dx + (z - a.z) * dz) / length);
    const p = { x: a.x + dx * t, z: a.z + dz * t };
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < best) {
      best = d;
      at = p;
    }
  }
  const d = Math.max(best, 1e-6);
  return { d: best, ux: (x - at.x) / d, uz: (z - at.z) / d };
}

/** Falls from 1 at the crest to 0 at the foot, evenly in between: its steepest place is `1 / (1 - BEND)`. */
const BEND = 0.26;
function flank(t: number): number {
  if (t >= 1) return 0;
  const k = 1 / (2 * BEND * (1 - BEND));
  if (t < BEND) return 1 - k * t * t;
  if (t > 1 - BEND) return k * (1 - t) * (1 - t);
  return 1 - k * BEND * (2 * t - BEND);
}

/**
 * Height (m) of the highest of `hills` at (x, z), rounded where two of them meet; 0 outside them. `seedOf(0…5)` are the
 * noise seeds.
 */
export function hillHeight(
  hills: readonly Hill[],
  x: number,
  z: number,
  seedOf: (k: number) => number,
): number {
  const n = (k: number, scale: number) => valueNoise(seedOf(k), x, z, scale) - 0.5;
  // Bays and noses: the outline bends at 88 m and frays at 21 m (finer, and the backs grow too steep).
  const wx = x + 26 * n(0, 88) + 4 * n(1, 21);
  const wz = z + 26 * n(2, 88) + 4 * n(3, 21);
  const crag = 0.5 + n(4, 9);
  const long = 0.5 + n(5, 90);
  let sum = 0;
  for (const hill of hills) {
    const { d, ux, uz } = toCrest(hill, wx, wz);
    if (d >= hill.back) continue;
    let width = hill.back * (0.9 + 0.1 * long);
    if (hill.face) {
      const toward = (hill.face.toward * Math.PI) / 180;
      const side = ux * Math.sin(toward) + uz * Math.cos(toward);
      // Gullies break the face, its foot runs out in places.
      const face = hill.face.width * (0.75 + 0.7 * crag);
      width = lerp(width, face, smoothstep((side - 0.02) / 0.62));
    }
    const h = hill.height * (0.78 + 0.3 * long) * flank(d / width);
    sum += h * h * h;
  }
  return Math.cbrt(sum);
}
