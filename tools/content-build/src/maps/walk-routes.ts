/**
 * M6.5 (ADR 0085, docs/milestones/M6.5.md §3.3): the way of somebody who walks between two stops, found on the map when
 * the content is built. A changed map therefore moves the walkers without anybody drawing a line anew, and at run time
 * nobody searches.
 *
 * A* over a 1 m grid; free is a point with 0.6 m of walkable ground around it, no burning ground and some distance from
 * people and stones; off the roads a metre costs more. Then the points are pulled straight as long as that is not dearer,
 * and every piece of the result is free every 0.25 m. Deterministic.
 *
 * H1: stairs that are free only between the points of the grid are walked straight from one written point to the next (`via`).
 */
import { decodeGroundRuns, type GroundType, type ZoneMap } from '@ronnage/content-schema';
import { decodeNav, type DecodedNav } from './zone-checks';

export interface WalkPoint {
  x: number;
  z: number;
}
/** A walker passes no nearer than `radius` metres. */
export interface KeepOff extends WalkPoint {
  radius: number;
}

export const WALK_CLEARANCE_M = 0.6;
/** Distance between two tests of a piece of the way. */
export const WALK_PROBE_M = 0.25;
/** What a metre off the roads costs, a metre on them costs 1. */
const OFF_ROAD_COST = 2.2;
const ROADS: ReadonlySet<GroundType> = new Set(['dirt', 'cobble', 'bridge', 'boardwalk']);
/** Ground nobody walks over, though it is open (it burns the players). */
const CLOSED: ReadonlySet<GroundType> = new Set(['ember']);
/** Ground around the straight line that is searched first; only when there is no way, the whole zone. */
const MARGIN_M = 90;
/** A straight piece may cost this much more than the way it replaces. */
const STRAIGHT_TOLERANCE = 1.02;
/** Longest straight piece looked for, in points of the grid. */
const LONGEST_PIECE = 90;

/** The map as a walker sees it. */
export interface WalkGround {
  readonly width: number;
  readonly depth: number;
  /** Can somebody walk over exactly this point? */
  free(x: number, z: number): boolean;
  cost(x: number, z: number): number;
}

export function walkGroundOf(map: ZoneMap, keepOff: readonly KeepOff[]): WalkGround {
  const nav = decodeNav(map);
  const { ground } = map;
  const types = decodeGroundRuns(ground.runs, ground.cols * ground.rows);
  const typeAt = (x: number, z: number): GroundType | undefined => {
    const col = Math.min(ground.cols - 1, Math.floor(x / ground.cell_size_m));
    const row = Math.min(ground.rows - 1, Math.floor(z / ground.cell_size_m));
    return ground.palette[types[row * ground.cols + col] as number];
  };
  const isOneOf = (kinds: ReadonlySet<GroundType>, x: number, z: number): boolean => {
    const type = typeAt(x, z);
    return type !== undefined && kinds.has(type);
  };
  return {
    width: map.width_m,
    depth: map.depth_m,
    free: (x, z) =>
      hasRoom(nav, x, z) &&
      !isOneOf(CLOSED, x, z) &&
      keepOff.every((spot) => Math.hypot(spot.x - x, spot.z - z) >= spot.radius),
    cost: (x, z) => (isOneOf(ROADS, x, z) ? 1 : OFF_ROAD_COST),
  };
}

/** No blocked cell (and no end of the map) within `WALK_CLEARANCE_M`. */
function hasRoom({ cols, rows, cellSize, blocked }: DecodedNav, x: number, z: number): boolean {
  const r = WALK_CLEARANCE_M;
  if (x < r || z < r || x > cols * cellSize - r || z > rows * cellSize - r) return false;
  const last = (value: number, count: number) => Math.min(count - 1, Math.floor(value / cellSize));
  for (let row = Math.floor((z - r) / cellSize); row <= last(z + r, rows); row++) {
    for (let col = Math.floor((x - r) / cellSize); col <= last(x + r, cols); col++) {
      if (blocked[row * cols + col] === 0) continue;
      const dx = Math.max(col * cellSize - x, 0, x - (col + 1) * cellSize);
      const dz = Math.max(row * cellSize - z, 0, z - (row + 1) * cellSize);
      if (dx * dx + dz * dz < r * r) return false;
    }
  }
  return true;
}

const lengthOf = (a: WalkPoint, b: WalkPoint): number => Math.hypot(b.x - a.x, b.z - a.z);

/** Points every `WALK_PROBE_M` on the way from `a` to `b`, both included. */
function* probes(a: WalkPoint, b: WalkPoint): Generator<WalkPoint> {
  const steps = Math.max(1, Math.ceil(lengthOf(a, b) / WALK_PROBE_M));
  for (let i = 0; i <= steps; i++) {
    yield { x: a.x + ((b.x - a.x) * i) / steps, z: a.z + ((b.z - a.z) * i) / steps };
  }
}

/** First point of the straight way that is not free, null = all of it is. */
export function blockedOn(ground: WalkGround, a: WalkPoint, b: WalkPoint): WalkPoint | null {
  for (const point of probes(a, b)) if (!ground.free(point.x, point.z)) return point;
  return null;
}

function pieceCost(ground: WalkGround, a: WalkPoint, b: WalkPoint): number {
  let sum = 0;
  let count = 0;
  for (const { x, z } of probes(a, b)) {
    sum += ground.cost(x, z);
    count++;
  }
  return (sum / count) * lengthOf(a, b);
}

/** Smallest first; equal ones in the order they came. */
class Queue {
  private readonly keys: number[] = [];
  private readonly values: number[] = [];

  push(key: number, value: number): void {
    const { keys, values } = this;
    let at = keys.length;
    keys.push(key);
    values.push(value);
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if ((keys[parent] as number) <= key) break;
      keys[at] = keys[parent] as number;
      values[at] = values[parent] as number;
      at = parent;
    }
    keys[at] = key;
    values[at] = value;
  }

  pop(): number | undefined {
    const { keys, values } = this;
    const top = values[0];
    const key = keys.pop();
    const value = values.pop();
    if (key === undefined || value === undefined || keys.length === 0) return top;
    let at = 0;
    for (;;) {
      let child = 2 * at + 1;
      if (child >= keys.length) break;
      if (child + 1 < keys.length && (keys[child + 1] as number) < (keys[child] as number)) child++;
      if ((keys[child] as number) >= key) break;
      keys[at] = keys[child] as number;
      values[at] = values[child] as number;
      at = child;
    }
    keys[at] = key;
    values[at] = value;
    return top;
  }
}

const NEIGHBOURS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;

/** A* over the whole metres of a rectangle; the points between `from` and `to` with both of them, null = no way. */
function search(
  ground: WalkGround,
  from: WalkPoint,
  to: WalkPoint,
  margin: number,
): WalkPoint[] | null {
  const x0 = Math.max(0, Math.floor(Math.min(from.x, to.x) - margin));
  const z0 = Math.max(0, Math.floor(Math.min(from.z, to.z) - margin));
  const cols = Math.min(ground.width, Math.ceil(Math.max(from.x, to.x) + margin)) - x0 + 1;
  const rows = Math.min(ground.depth, Math.ceil(Math.max(from.z, to.z) + margin)) - z0 + 1;
  const pointOf = (node: number): WalkPoint => ({
    x: x0 + (node % cols),
    z: z0 + Math.floor(node / cols),
  });
  // What is known of the points of the quarter metres: 0 = not asked yet, 1 = free, 2 = not.
  const fine = 4 * (cols - 1) + 1;
  const known = new Uint8Array(fine * (4 * (rows - 1) + 1));
  const isFree = (qx: number, qz: number): boolean => {
    const at = qz * fine + qx;
    if (known[at] === 0) known[at] = ground.free(x0 + qx / 4, z0 + qz / 4) ? 1 : 2;
    return known[at] === 1;
  };

  const goal = cols * rows;
  const dearness = new Float64Array(goal + 1).fill(Number.POSITIVE_INFINITY);
  const cameFrom = new Int32Array(goal + 1).fill(-1);
  const done = new Uint8Array(goal + 1);
  const queue = new Queue();
  const reach = (node: number, before: number, cost: number): void => {
    if (cost >= (dearness[node] as number)) return;
    dearness[node] = cost;
    cameFrom[node] = before;
    queue.push(cost + (node === goal ? 0 : lengthOf(pointOf(node), to)), node);
  };
  /** Nodes of the grid beside a stop that lead straight to it. */
  const around = (stop: WalkPoint): number[] => {
    const nodes: number[] = [];
    for (let z = Math.ceil(stop.z - 1.5); z <= stop.z + 1.5; z++) {
      for (let x = Math.ceil(stop.x - 1.5); x <= stop.x + 1.5; x++) {
        if (x < x0 || z < z0 || x >= x0 + cols || z >= z0 + rows) continue;
        if (!blockedOn(ground, stop, { x, z })) nodes.push((z - z0) * cols + x - x0);
      }
    }
    return nodes;
  };
  const last = new Set(around(to));
  for (const node of around(from)) reach(node, -1, pieceCost(ground, from, pointOf(node)));

  for (let node = queue.pop(); node !== undefined; node = queue.pop()) {
    if (node === goal) break;
    if (done[node] === 1) continue;
    done[node] = 1;
    const cost = dearness[node] as number;
    const col = node % cols;
    const row = Math.floor(node / cols);
    const here = pointOf(node);
    if (last.has(node)) reach(goal, node, cost + pieceCost(ground, here, to));
    const hereCost = ground.cost(here.x, here.z);
    for (const [dx, dz] of NEIGHBOURS) {
      const [toCol, toRow] = [col + dx, row + dz];
      if (toCol < 0 || toRow < 0 || toCol >= cols || toRow >= rows) continue;
      const next = toRow * cols + toCol;
      if (done[next] === 1) continue;
      let open = true;
      for (let step = 1; step <= 4 && open; step++)
        open = isFree(4 * col + dx * step, 4 * row + dz * step);
      if (!open) continue;
      const price = (hereCost + ground.cost(here.x + dx, here.z + dz)) / 2;
      reach(next, node, cost + price * Math.hypot(dx, dz));
    }
  }
  if (cameFrom[goal] === -1) return null;
  const way: WalkPoint[] = [{ ...to }];
  for (let node = cameFrom[goal] as number; node !== -1; node = cameFrom[node] as number)
    way.push(pointOf(node));
  way.push({ ...from });
  return way.reverse();
}

/** Leaves out every point a straight piece can replace. */
function pullStraight(ground: WalkGround, way: readonly WalkPoint[]): WalkPoint[] {
  const upTo = [0];
  for (let i = 1; i < way.length; i++) {
    const [a, b] = [way[i - 1] as WalkPoint, way[i] as WalkPoint];
    upTo.push((upTo[i - 1] as number) + pieceCost(ground, a, b));
  }
  const kept = [way[0] as WalkPoint];
  for (let i = 0; i < way.length - 1;) {
    let best = i + 1;
    for (let j = i + 2; j < way.length && j - i <= LONGEST_PIECE; j++) {
      const [a, b] = [way[i] as WalkPoint, way[j] as WalkPoint];
      const before = (upTo[j] as number) - (upTo[i] as number);
      if (pieceCost(ground, a, b) <= before * STRAIGHT_TOLERANCE && !blockedOn(ground, a, b))
        best = j;
    }
    kept.push(way[best] as WalkPoint);
    i = best;
  }
  return kept;
}

/** The way from stop to stop over the points in between, null when two of them are not connected. */
export function findWalk(ground: WalkGround, points: readonly WalkPoint[]): WalkPoint[] | null {
  const way: WalkPoint[] = [];
  for (let i = 1; i < points.length; i++) {
    const [from, to] = [points[i - 1] as WalkPoint, points[i] as WalkPoint];
    const found =
      search(ground, from, to, MARGIN_M) ??
      (blockedOn(ground, from, to) ? null : [from, to]) ??
      search(ground, from, to, Math.max(ground.width, ground.depth));
    if (!found) return null;
    way.push(...pullStraight(ground, found).slice(i === 1 ? 0 : 1));
  }
  return way;
}
