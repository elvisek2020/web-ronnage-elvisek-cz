/** Pure helpers of the M2 scenario: path geometry and the walking timeout (M2.md §8.3). */
import type { PathMessage } from '@ronnage/protocol';

export interface Point {
  x: number;
  z: number;
}

export function distance(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dz * dz);
}

/** Last point of a flattened `[x0, z0, x1, z1, …]` path; throws for a malformed one. */
export function pathEnd(points: readonly number[]): Point {
  if (points.length < 4 || points.length % 2 !== 0) {
    throw new RangeError(`malformed path with ${points.length} numbers`);
  }
  return { x: points[points.length - 2] as number, z: points[points.length - 1] as number };
}

/** Polyline length of a flattened path in metres. */
export function pathLength(points: readonly number[]): number {
  let length = 0;
  for (let i = 2; i + 1 < points.length; i += 2) {
    length += distance(
      { x: points[i - 2] as number, z: points[i - 1] as number },
      { x: points[i] as number, z: points[i + 1] as number },
    );
  }
  return length;
}

/** Where a `path` answer leads: M4.15 the destination of a long walk, else the last point. */
export function walkGoal(path: PathMessage): Point {
  return path.route ? { x: path.route.x, z: path.route.z } : pathEnd(path.points);
}

/** How long walking a path (M4.15: the whole long walk) may take: length / speed plus `slackMs`. */
export function walkTimeoutMs(path: PathMessage, slackMs: number): number {
  // The route length is an estimate (±12 %).
  const metres = path.route ? path.route.remainingM * 1.15 : pathLength(path.points);
  const walk = path.speed > 0 ? (metres / path.speed) * 1000 : 0;
  return Math.ceil(walk) + slackMs;
}

/** "(x, z)" with two decimals, for messages. */
export function formatPoint(p: Point): string {
  return `(${p.x.toFixed(2)}, ${p.z.toFixed(2)})`;
}
