/**
 * P1 (docs/milestones/T1.md §4): the lines of the shoals, i.e. the gullies one is carried along and the chain of the great anchor. The content
 * says a few points (`zone.tide.gullies`, `zone.tide.chain`); the map generator, the simulation and the client draw the same curve and the
 * same links from here, so what is solid is what one sees. Only sums and products, hence the same number on every machine. Pure.
 */
import type { TideChain, TideGully, TidePoint } from '@ronnage/content-schema';

/** Pieces between two points of a line. */
const PIECES = 8;

/** Catmull-Rom through all points, `PIECES` straight pieces between two of them; the ends are the first and the last point. */
export function smoothLine(points: readonly TidePoint[]): TidePoint[] {
  const last = points.length - 1;
  const at = (k: number) => points[Math.max(0, Math.min(last, k))] as TidePoint;
  const out: TidePoint[] = [];
  for (let i = 0; i < last; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let k = 0; k < PIECES; k++) {
      const t = k / PIECES;
      const on = (m: 0 | 1) =>
        0.5 *
        (2 * b[m] +
          (c[m] - a[m]) * t +
          (2 * a[m] - 5 * b[m] + 4 * c[m] - d[m]) * t * t +
          (3 * b[m] - a[m] - 3 * c[m] + d[m]) * t * t * t);
      out.push([on(0), on(1)]);
    }
  }
  if (last >= 0) out.push(at(last));
  return out;
}

export interface LineSpot {
  /** From the point to the line (m). */
  distance: number;
  /** Index of the point the nearest piece begins with. */
  piece: number;
  /** Direction of that piece: heading, 0 = +Z, a quarter turn = +X. */
  heading: number;
}

/** Where a line passes nearest to a point; null for a line without a piece. */
export function nearestOnLine(line: readonly TidePoint[], x: number, z: number): LineSpot | null {
  let best: LineSpot | null = null;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1] as TidePoint, line[i] as TidePoint];
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
    const along = ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1);
    const t = Math.max(0, Math.min(1, along));
    const distance = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
    if (best && distance >= best.distance) continue;
    best = { distance, piece: i - 1, heading: Math.atan2(dx, dz) };
  }
  return best;
}

/** A gully with the curve everybody uses. */
export interface OpenGully {
  readonly id: string;
  readonly halfM: number;
  /** From where the sea comes from towards the land. */
  readonly line: readonly TidePoint[];
}
export const openGullies = (gullies: readonly TideGully[]): OpenGully[] =>
  gullies.map(({ id, half_m, line }) => ({ id, halfM: half_m, line: smoothLine(line) }));

export interface GullySpot extends LineSpot {
  readonly gully: OpenGully;
}

/** The gully whose middle passes nearest; null without any. Whether one stands in it says `floodedKindAt`, never this distance. */
export function nearestGully(
  gullies: readonly OpenGully[],
  x: number,
  z: number,
): GullySpot | null {
  let best: GullySpot | null = null;
  for (const gully of gullies) {
    const spot = nearestOnLine(gully.line, x, z);
    if (spot && (!best || spot.distance < best.distance)) best = { ...spot, gully };
  }
  return best;
}

/** Heading of the current at a spot of a gully: along its line with the flood, against it with the ebb. */
export const flowHeading = ({ heading }: Pick<LineSpot, 'heading'>, flow: 1 | -1): number =>
  flow === 1 ? heading : heading > 0 ? heading - Math.PI : heading + Math.PI;

// --- the chain ------------------------------------------------------------------------------------

/** A link and the solid block of one that stands (m). Between two links of the same pose there are `2 * stepM`. */
export const CHAIN_LINK = { stepM: 3.2, solidHalfM: 1.75, solidHalfWideM: 0.45 } as const;

export interface ChainLink {
  x: number;
  z: number;
  /** Heading of the chain there. */
  heading: number;
  /**
   * Links stand and lie in turns, and **every third standing one has fallen over**: one can step through there, else the chain would be a
   * fence for keys and thumbs. Only `stands` is solid.
   */
  pose: 'stands' | 'lies' | 'fallen';
}

/** Every link from the beach to the end; the generator closes the cells of the standing ones, the client draws them all. */
export function chainLinksOf({ line, tail }: TideChain): ChainLink[] {
  let standing = 0;
  const main = linksOn(smoothLine(line)).map((link, i): ChainLink => {
    if (i % 2 === 1) return { ...link, pose: 'lies' };
    return { ...link, pose: standing++ % 3 === 2 ? 'fallen' : 'stands' };
  });
  const end = tail ? linksOn(smoothLine(tail)) : [];
  return [...main, ...end.map((link): ChainLink => ({ ...link, pose: 'lies' }))];
}

/** One spot every `stepM` along a line, the first one at its beginning. */
function linksOn(line: readonly TidePoint[]): Omit<ChainLink, 'pose'>[] {
  const out: Omit<ChainLink, 'pose'>[] = [];
  let next = 0;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1] as TidePoint, line[i] as TidePoint];
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
    const length = Math.hypot(dx, dz);
    for (; next < length; next += CHAIN_LINK.stepM) {
      const t = next / length;
      out.push({ x: a[0] + dx * t, z: a[1] + dz * t, heading: Math.atan2(dx, dz) });
    }
    next -= length;
  }
  return out;
}
