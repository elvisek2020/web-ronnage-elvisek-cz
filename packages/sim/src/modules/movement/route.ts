/**
 * Long walks (M4.15, ADR 0048, docs/modules/movement.md): A* over the coarse `RouteGraph` of a zone
 * and the choice of the next leg. Pure functions; `planMove` and `movement.route` use them.
 */
import type { Point2, RouteGraph } from '../spatial';
import { OpenHeap } from './pathfinding';

export type RouteSearchResult =
  /** `nodes` = start node first, goal node last (one node when both are the same). */
  | { ok: true; nodes: number[]; expanded: number }
  /** `limit` = `maxNodes` expansions were not enough (the answer is unknown). */
  | { ok: false; reason: 'unreachable' | 'limit'; expanded: number };

interface RouteScratch {
  generation: number;
  readonly stamp: Uint32Array;
  readonly closed: Uint32Array;
  readonly g: Float64Array;
  readonly parent: Int32Array;
  readonly open: OpenHeap;
}

/** Search scratch per graph; `generation` marks fresh values, so searches never see old ones. */
const scratchByGraph = new WeakMap<RouteGraph, RouteScratch>();

function scratchFor(graph: RouteGraph): RouteScratch {
  let scratch = scratchByGraph.get(graph);
  if (!scratch) {
    scratch = {
      generation: 0,
      stamp: new Uint32Array(graph.size),
      closed: new Uint32Array(graph.size),
      g: new Float64Array(graph.size),
      parent: new Int32Array(graph.size),
      open: new OpenHeap(),
    };
    scratchByGraph.set(graph, scratch);
  }
  if (scratch.generation >= 0xffff_fffe) {
    scratch.stamp.fill(0);
    scratch.closed.fill(0);
    scratch.generation = 0;
  }
  scratch.generation += 1;
  scratch.open.clear();
  return scratch;
}

/**
 * Shortest chain of nodes from node `start` to node `goal` (A* with the straight-line distance of
 * the representatives as the heuristic; ties by lower f, lower h, lower node id: deterministic).
 * At most `maxNodes` expansions.
 */
export function findRoute(
  graph: RouteGraph,
  start: number,
  goal: number,
  maxNodes: number,
): RouteSearchResult {
  if (start < 0 || goal < 0 || start >= graph.size || goal >= graph.size) {
    return { ok: false, reason: 'unreachable', expanded: 0 };
  }
  const limit = Math.max(0, Math.floor(maxNodes));
  if (limit === 0) return { ok: false, reason: 'limit', expanded: 0 };
  const { x, z, edgeStart, edgeTo, edgeCost } = graph;
  const goalX = x[goal] as number;
  const goalZ = z[goal] as number;
  const heuristic = (node: number): number => {
    const dx = (x[node] as number) - goalX;
    const dz = (z[node] as number) - goalZ;
    return Math.sqrt(dx * dx + dz * dz);
  };
  const scratch = scratchFor(graph);
  const { generation, stamp, closed, g: costs, parent, open } = scratch;
  stamp[start] = generation;
  costs[start] = 0;
  parent[start] = -1;
  const h0 = heuristic(start);
  open.push(h0, h0, start);

  let expanded = 0;
  while (open.size > 0) {
    const node = open.pop();
    if (closed[node] === generation) continue;
    closed[node] = generation;
    expanded += 1;
    if (node === goal) {
      const nodes: number[] = [];
      for (let i = goal; i !== -1; i = parent[i] as number) nodes.push(i);
      return { ok: true, nodes: nodes.reverse(), expanded };
    }
    if (expanded >= limit) return { ok: false, reason: 'limit', expanded };
    const cost = costs[node] as number;
    const last = edgeStart[node + 1] as number;
    for (let e = edgeStart[node] as number; e < last; e++) {
      const next = edgeTo[e] as number;
      if (closed[next] === generation) continue;
      const g = cost + (edgeCost[e] as number);
      if (stamp[next] === generation && g >= (costs[next] as number)) continue;
      stamp[next] = generation;
      costs[next] = g;
      parent[next] = node;
      const h = heuristic(next);
      open.push(g + h, h, next);
    }
  }
  return { ok: false, reason: 'unreachable', expanded };
}

function distance(a: Point2, b: Point2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  return Math.sqrt(dx * dx + dz * dz);
}

const nodePoint = (graph: RouteGraph, node: number): Point2 => ({
  x: graph.x[node] as number,
  z: graph.z[node] as number,
});

/**
 * Estimated metres from `from` over `nodes[next]`, `nodes[next + 1]`, … to `goal`. The last node is
 * the goal's own part, so the goal itself stands in for its representative.
 */
export function routeLength(
  graph: RouteGraph,
  nodes: readonly number[],
  next: number,
  from: Point2,
  goal: Point2,
): number {
  let total = 0;
  let at = from;
  for (let i = next; i < nodes.length - 1; i++) {
    const point = nodePoint(graph, nodes[i] as number);
    total += distance(at, point);
    at = point;
  }
  return total + distance(at, goal);
}

/** Where the next exact leg of a route ends. */
export interface LegTarget {
  /** The exact goal, or the representative point of `nodes[next]`. */
  point: Point2;
  /** Index into `nodes` the following leg starts with; `nodes.length` = the leg ends at the goal. */
  next: number;
}

/**
 * The farthest point of the route within `legM` metres of `from` along `nodes[next…]`: the exact
 * goal when it is that near, else the last node in reach (always at least `nodes[next]`, so every
 * leg makes progress).
 */
export function legTarget(
  graph: RouteGraph,
  nodes: readonly number[],
  next: number,
  from: Point2,
  goal: Point2,
  legM: number,
): LegTarget {
  const last = nodes.length - 1;
  if (next >= last) return { point: goal, next: nodes.length };
  let point = nodePoint(graph, nodes[next] as number);
  let travelled = distance(from, point);
  let index = next;
  while (index + 1 < last) {
    const following = nodePoint(graph, nodes[index + 1] as number);
    const d = distance(point, following);
    if (travelled + d > legM) return { point, next: index };
    travelled += d;
    point = following;
    index += 1;
  }
  if (travelled + distance(point, goal) <= legM) return { point: goal, next: nodes.length };
  return { point, next: index };
}
