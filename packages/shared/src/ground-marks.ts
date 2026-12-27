/**
 * R2.1 (ADR 0088, docs/modules/marks.md): geometry and times of attacks announced on the ground. Pure and one for all: the
 * simulation judges with it, `content:check` measures the warnings, bots flee, the client warns. Only the simulation
 * decides a hit, so the arithmetic need not be bit-equal everywhere (other than steering.ts).
 */
import { MAP_CELL_SIZE_M, type MarkRules, type MarkShape } from '@ronnage/content-schema';
import { hazardProbes } from './hazards';

/** A shape on the ground. `heading` in radians, 0 = +Z, π/2 = +X. */
export interface PlacedMark {
  shape: MarkShape;
  x: number;
  z: number;
  heading: number;
}

/** One edge of a shape: how deep a point lies behind it (negative = outside) and the unit direction that leads out there. */
interface Edge {
  depth: number;
  x: number;
  z: number;
}

/** Edges of the shape made smaller by `graceM` on every side. The point lies inside when it is behind all of them. */
function edgesAt(mark: PlacedMark, x: number, z: number, graceM: number): Edge[] {
  const { shape } = mark;
  const dx = x - mark.x;
  const dz = z - mark.z;
  const away = Math.hypot(dx, dz);
  const sin = Math.sin(mark.heading);
  const cos = Math.cos(mark.heading);
  // In the frame of the mark: `v` along its view, `u` to its right.
  const u = dx * cos - dz * sin;
  const v = dx * sin + dz * cos;
  const edge = (depth: number, du: number, dv: number): Edge => ({
    depth,
    x: du * cos + dv * sin,
    z: dv * cos - du * sin,
  });
  const outward = away > 0 ? { x: dx / away, z: dz / away } : { x: sin, z: cos };
  switch (shape.kind) {
    case 'circle':
    case 'flood':
      return [{ depth: shape.r - graceM - away, ...outward }];
    case 'ring':
      return [
        { depth: shape.r - graceM - away, ...outward },
        { depth: away - shape.inner - graceM, x: -outward.x, z: -outward.z },
      ];
    case 'cone': {
      const half = (shape.deg * Math.PI) / 360;
      const s = Math.sin(half);
      const c = Math.cos(half);
      return [
        { depth: shape.r - graceM - away, ...outward },
        edge(v * s - u * c - graceM, c, -s),
        edge(v * s + u * c - graceM, -c, -s),
      ];
    }
    case 'line': {
      const side = shape.w / 2 - graceM;
      return [
        edge(side - u, 1, 0),
        edge(side + u, -1, 0),
        edge(shape.len - graceM - v, 0, 1),
        edge(v - graceM, 0, -1),
      ];
    }
  }
}

/**
 * Does the shape hold a centre at (x, z)? `graceM` = `balance.marks.grace_m`: what only touches the edge is not hit. Whom a flood hits also
 * depends on the crusts: `strikesAt` (crusts.ts).
 */
export function insideMark(mark: PlacedMark, x: number, z: number, graceM: number): boolean {
  return edgesAt(mark, x, z, graceM).every(({ depth }) => depth >= 0);
}

/**
 * Longest way out of the shape on open ground (m), from its worst point. `nearM` = `ground.near_m` (R2.4): its origin lies so far
 * from the player at most, so the way into the middle of a ring is never longer than that. V1: out of a flood leads the way to a crust, `nearM` =
 * `balance.marks.crusts.clods.near_m`: where none lies nearer, a clod falls.
 */
export function worstWayOutM(shape: MarkShape, graceM: number, nearM?: number): number {
  const deepest = () => {
    switch (shape.kind) {
      case 'circle':
        return shape.r;
      case 'ring': {
        const half = (shape.r - shape.inner) / 2;
        return nearM === undefined ? half : Math.min(half, nearM - shape.inner);
      }
      case 'flood':
        return nearM ?? shape.r;
      case 'cone': {
        // Radius of the largest circle that fits in.
        const s = Math.sin((shape.deg * Math.PI) / 360);
        return (shape.r * s) / (1 + s);
      }
      case 'line':
        return Math.min(shape.len, shape.w) / 2;
    }
  };
  return Math.max(0, deepest() - graceM);
}

/** What passes before the first step of somebody who sees the mark (ms). */
function beforeFirstStepMs(rules: MarkRules): number {
  return rules.network_ms + rules.tick_ms + rules.reaction_ms + rules.reserve_ms;
}

/** How far somebody can walk before a warning of `warnMs` is over (m). */
export function walkBeforeHitM(warnMs: number, rules: MarkRules, speedMps: number): number {
  return Math.max(0, ((warnMs - beforeFirstStepMs(rules)) * speedMps) / 1000);
}

/**
 * Shortest warning (ms) that lets everybody inside leave on open ground. `plain` = an ordinary creature (`rank: normal`
 * without `leash_reset`), the first ones a player meets. `speedMps` = walking speed: a fight locks running. `nearM` as in
 * `worstWayOutM`.
 */
export function fairWarnMs(
  shape: MarkShape,
  rules: MarkRules,
  speedMps: number,
  plain = false,
  nearM?: number,
): number {
  const walkMs = (worstWayOutM(shape, rules.grace_m, nearM) * 1000) / speedMps;
  const least = plain ? Math.max(rules.min_warn_s, rules.min_warn_plain_s) : rules.min_warn_s;
  return Math.max(least * 1000, Math.ceil(beforeFirstStepMs(rules) + walkMs));
}

export interface WayOutOptions {
  /** Is (x, z) ground somebody can stand on? */
  walkable: (x: number, z: number) => boolean;
  /** Longest way (m). */
  maxM: number;
  graceM: number;
  /** May the way end here? Everywhere outside the mark when absent. */
  free?: (x: number, z: number) => boolean;
}

export interface WayOut {
  x: number;
  z: number;
  /** Length of the way (m). */
  m: number;
}

/** A way ends this far behind the edge (m). */
const BEHIND_EDGE_M = 0.05;
/** Room for rounding (m): a warning may be exactly as long as the way needs. */
const EPSILON_M = 1e-6;

/** Whole centimetres a step between two neighbouring cells costs. */
const STRAIGHT_CM = Math.round(MAP_CELL_SIZE_M * 100);
const DIAGONAL_CM = Math.ceil(MAP_CELL_SIZE_M * Math.SQRT2 * 100);

/** Round corners: cell by cell around what is closed, nearest first, never through the corner of a closed cell. */
export function wayAround(
  from: { x: number; z: number },
  { walkable, maxM }: Pick<WayOutOptions, 'maxM' | 'walkable'>,
  isOut: (x: number, z: number) => boolean,
): WayOut | null {
  const size = MAP_CELL_SIZE_M;
  const centre = (cell: number) => (cell + 0.5) * size;
  const open = (col: number, row: number) => walkable(centre(col), centre(row));
  const first = { col: Math.floor(from.x / size), row: Math.floor(from.z / size) };
  const toCentre = Math.hypot(centre(first.col) - from.x, centre(first.row) - from.z);
  const limit = Math.floor(maxM * 100);
  // One list of cells per centimetre of the way.
  const byCost: { col: number; row: number }[][] = [];
  const best = new Map<string, number>();
  const visit = (col: number, row: number, cost: number) => {
    const key = `${col}:${row}`;
    if (cost > limit || cost >= (best.get(key) ?? Infinity)) return;
    best.set(key, cost);
    (byCost[cost] ??= []).push({ col, row });
  };
  visit(first.col, first.row, Math.ceil(toCentre * 100));
  for (let cost = 0; cost <= limit; cost++) {
    for (const { col, row } of byCost[cost] ?? []) {
      if (best.get(`${col}:${row}`) !== cost) continue;
      const x = centre(col);
      const z = centre(row);
      if (isOut(x, z)) return { x, z, m: cost / 100 };
      for (let dc = -1; dc <= 1; dc++) {
        for (let dr = -1; dr <= 1; dr++) {
          if ((dc === 0 && dr === 0) || !open(col + dc, row + dr)) continue;
          const diagonal = dc !== 0 && dr !== 0;
          if (diagonal && !(open(col + dc, row) && open(col, row + dr))) continue;
          visit(col + dc, row + dr, cost + (diagonal ? DIAGONAL_CM : STRAIGHT_CM));
        }
      }
    }
  }
  return null;
}

/**
 * Shortest way for somebody inside the mark to a free place outside it; null = none within `maxM`. First straight over
 * the edges, then around walls (a little too long rather than too short).
 */
export function wayOut(
  mark: PlacedMark,
  from: { x: number; z: number },
  options: WayOutOptions,
): WayOut | null {
  const { walkable, maxM, graceM, free = () => true } = options;
  const edges = edgesAt(mark, from.x, from.z, graceM).sort((a, b) => a.depth - b.depth);
  if ((edges[0]?.depth ?? -1) < 0 && free(from.x, from.z)) return { x: from.x, z: from.z, m: 0 };
  const isOut = (x: number, z: number) => !insideMark(mark, x, z, graceM) && free(x, z);
  let straight: WayOut | null = null;
  for (const [i, { depth, x, z }] of edges.entries()) {
    if (depth < 0 || depth > maxM + EPSILON_M) continue;
    const m = depth + BEHIND_EDGE_M;
    const to = { x: from.x + x * m, z: from.z + z * m };
    if (!isOut(to.x, to.z)) continue;
    if (![...hazardProbes(from, to, Infinity)].every((p) => walkable(p.x, p.z))) continue;
    straight = { ...to, m: depth };
    // Nothing is nearer than the nearest edge.
    if (i === 0) return straight;
    break;
  }
  const around = wayAround(from, options, isOut);
  return around && (!straight || around.m < straight.m) ? around : straight;
}
