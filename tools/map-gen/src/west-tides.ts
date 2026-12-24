/**
 * M6.4 (docs/milestones/M6.4.md §6): the tideways of Slaniska. Creeks of mud wind over the flats and join on their way to the
 * sea; two of them end as inlets the sea still fills. Everything else of the ground follows them: wet sand beside
 * the mud, white crust where the water dries, salt meadow where it no longer comes.
 *
 * Pure functions of the seed (`hashInts(seed, 900 + k)`, k 70–79). Read by ./west (ground, heights) and ./south-shape (shore).
 */
import { lerp, nearestOnPolyline, polylineLength } from './canvas';
import type { Point } from './layout';
import { hashInts, valueNoise } from './random';

interface Tideway {
  points: readonly Point[];
  /** Half width of the mud at its head and at its end (m). */
  half: readonly [number, number];
  /** Its last metres are an inlet of the sea with this half width at the mouth. */
  inlet?: { length: number; half: number };
}

const TIDEWAYS: readonly Tideway[] = [
  {
    // Along the western edge, round the salt works.
    points: [
      { x: 118, z: 1106 },
      { x: 92, z: 1148 },
      { x: 58, z: 1190 },
      { x: 38, z: 1240 },
      { x: 33, z: 1300 },
      { x: 48, z: 1346 },
      { x: 92, z: 1376 },
      { x: 136, z: 1402 },
      { x: 152, z: 1440 },
      { x: 148, z: 1470 },
      { x: 154, z: 1512 },
    ],
    half: [1.2, 5.2],
    inlet: { length: 66, half: 6 },
  },
  {
    // Between the village and the wreck path.
    points: [
      { x: 146, z: 1330 },
      { x: 128, z: 1354 },
      { x: 132, z: 1398 },
    ],
    half: [1, 2.6],
  },
  {
    // The middle: down from the dunes.
    points: [
      { x: 232, z: 1092 },
      { x: 246, z: 1140 },
      { x: 232, z: 1184 },
      { x: 246, z: 1232 },
      { x: 228, z: 1290 },
      { x: 246, z: 1340 },
      { x: 278, z: 1384 },
      { x: 290, z: 1418 },
      { x: 284, z: 1466 },
    ],
    half: [1.2, 5],
    inlet: { length: 54, half: 5.5 },
  },
  {
    points: [
      { x: 316, z: 1148 },
      { x: 292, z: 1192 },
      { x: 262, z: 1212 },
      { x: 242, z: 1236 },
    ],
    half: [0.9, 2.6],
  },
  {
    points: [
      { x: 312, z: 1322 },
      { x: 286, z: 1336 },
      { x: 262, z: 1360 },
    ],
    half: [0.9, 2.4],
  },
  {
    points: [
      { x: 196, z: 1186 },
      { x: 214, z: 1212 },
      { x: 236, z: 1222 },
    ],
    half: [0.8, 2.2],
  },
];

const LENGTHS = TIDEWAYS.map(({ points }) => polylineLength(points));

/** Bends the straight lines of the plan. */
function winding(x: number, z: number, seed: number): Point {
  const n = (k: number, scale: number) => valueNoise(hashInts(seed, 900 + k), x, z, scale) - 0.5;
  return {
    x: x + 26 * n(70, 38) + 5 * n(71, 11),
    z: z + 26 * n(72, 38) + 5 * n(73, 11),
  };
}

/** Distance (m) to the edge of the nearest creek: < 0 in its mud. */
export function creekDistance(x: number, z: number, seed: number): number {
  if (x > 350) return Infinity;
  const p = winding(x, z, seed);
  let best = Infinity;
  TIDEWAYS.forEach(({ points, half }, k) => {
    const { distance, s } = nearestOnPolyline(points, p.x, p.z);
    best = Math.min(best, distance - lerp(half[0], half[1], s / (LENGTHS[k] as number)));
  });
  return best;
}

/** Distance (m) to the water of the nearest inlet: < 0 in it. */
export function inletDistance(x: number, z: number, seed: number): number {
  if (x > 350 || z < 1370) return Infinity;
  const p = winding(x, z, seed);
  let best = Infinity;
  TIDEWAYS.forEach(({ points, inlet }, k) => {
    if (!inlet) return;
    const { distance, s } = nearestOnPolyline(points, p.x, p.z);
    const run = s - ((LENGTHS[k] as number) - inlet.length);
    // Opens from nothing at its head to the mouth.
    const half = inlet.half * Math.min(1, run / (inlet.length * 0.45));
    if (run <= 0) best = Math.min(best, Math.hypot(distance, run) + 0.01);
    else best = Math.min(best, distance - half);
  });
  return best;
}
