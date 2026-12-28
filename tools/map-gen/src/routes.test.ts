/**
 * Walking distances on the generated map (docs/milestones/M4.2.md §4.1, §5, §10): the beginner
 * meadow and the ford are close to the town, and the E2E `play` scenario's partial-path and detour
 * target pairs really have a shortest path in (160, 200] m and above 200 m.
 *
 * `planReference` mirrors the sim's planner (packages/sim/src/modules/movement/pathfinding.ts:
 * 8-neighbour grid A* with octile costs 1000/1414, no corner cutting, open list ordered by
 * (f, h, cell index); supercover line of sight; string pulling over the cell centres). Map-gen
 * must not depend on the sim, so the reference lives here like `nearestWalkable` in index.test.ts;
 * the E2E run checks the same pairs against the real server.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decodeNav, importTiledMap, readHeightPng, type DecodedNav } from '@ronnage/content-build';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  BRIDGE,
  FORD,
  HEIGHT_IMAGE,
  HONEY_MEADOW_CENTRE,
  MAP_FILE,
  PLAYER_SPAWN,
  type Point,
} from './index';

const STRAIGHT = 1000;
const DIAGONAL = 1414;
const NEIGHBOURS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
];

interface Planned {
  points: Point[];
  length: number;
  /** Octile length of the A* cell path in metres (before smoothing). */
  gridLength: number;
}

function walkableCell(nav: DecodedNav, col: number, row: number): boolean {
  return (
    col >= 0 &&
    row >= 0 &&
    col < nav.cols &&
    row < nav.rows &&
    nav.blocked[row * nav.cols + col] === 0
  );
}

/** Open list with the sim's total order (f, then h, then cell index). */
class Heap {
  private readonly items: [number, number, number][] = [];
  get size(): number {
    return this.items.length;
  }
  private static before(a: [number, number, number], b: [number, number, number]): boolean {
    if (a[0] !== b[0]) return a[0] < b[0];
    if (a[1] !== b[1]) return a[1] < b[1];
    return a[2] < b[2];
  }
  push(item: [number, number, number]): void {
    const items = this.items;
    items.push(item);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (
        !Heap.before(
          items[i] as [number, number, number],
          items[parent] as [number, number, number],
        )
      )
        break;
      [items[i], items[parent]] = [
        items[parent] as [number, number, number],
        items[i] as [number, number, number],
      ];
      i = parent;
    }
  }
  pop(): number {
    const items = this.items;
    const top = items[0] as [number, number, number];
    const last = items.pop() as [number, number, number];
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let smallest = i;
        if (
          l < items.length &&
          Heap.before(
            items[l] as [number, number, number],
            items[smallest] as [number, number, number],
          )
        )
          smallest = l;
        if (
          r < items.length &&
          Heap.before(
            items[r] as [number, number, number],
            items[smallest] as [number, number, number],
          )
        )
          smallest = r;
        if (smallest === i) break;
        [items[i], items[smallest]] = [
          items[smallest] as [number, number, number],
          items[i] as [number, number, number],
        ];
        i = smallest;
      }
    }
    return top[2];
  }
}

function findCells(nav: DecodedNav, start: number, goal: number): number[] | null {
  const { cols } = nav;
  const gc = goal % cols;
  const gr = (goal - gc) / cols;
  const heuristic = (col: number, row: number) => {
    const dc = Math.abs(col - gc);
    const dr = Math.abs(row - gr);
    return STRAIGHT * (Math.max(dc, dr) - Math.min(dc, dr)) + DIAGONAL * Math.min(dc, dr);
  };
  const g = new Map<number, number>([[start, 0]]);
  const parent = new Map<number, number>([[start, -1]]);
  const closed = new Set<number>();
  const open = new Heap();
  const sc = start % cols;
  open.push([heuristic(sc, (start - sc) / cols), heuristic(sc, (start - sc) / cols), start]);
  const walk = (col: number, row: number) =>
    (col >= 0 && row >= 0 && col < nav.cols && row < nav.rows && row * cols + col === start) ||
    walkableCell(nav, col, row);
  while (open.size > 0) {
    const current = open.pop();
    if (closed.has(current)) continue;
    closed.add(current);
    if (current === goal) {
      const cells: number[] = [];
      for (let i = current; i !== -1; i = parent.get(i) as number) cells.push(i);
      return cells.reverse();
    }
    const col = current % cols;
    const row = (current - col) / cols;
    for (const [dc, dr] of NEIGHBOURS) {
      const nc = col + dc;
      const nr = row + dr;
      if (!walk(nc, nr)) continue;
      const diagonal = dc !== 0 && dr !== 0;
      if (diagonal && (!walk(col + dc, row) || !walk(col, row + dr))) continue;
      const next = nr * cols + nc;
      if (closed.has(next)) continue;
      const cost = (g.get(current) as number) + (diagonal ? DIAGONAL : STRAIGHT);
      if (g.has(next) && cost >= (g.get(next) as number)) continue;
      g.set(next, cost);
      parent.set(next, current);
      const h = heuristic(nc, nr);
      open.push([cost + h, h, next]);
    }
  }
  return null;
}

function lineOfSight(nav: DecodedNav, a: Point, b: Point): boolean {
  const size = nav.cellSize;
  const x0 = a.x / size;
  const z0 = a.z / size;
  const x1 = b.x / size;
  const z1 = b.z / size;
  let col = Math.min(Math.floor(x0), nav.cols - 1);
  let row = Math.min(Math.floor(z0), nav.rows - 1);
  const endCol = Math.min(Math.floor(x1), nav.cols - 1);
  const endRow = Math.min(Math.floor(z1), nav.rows - 1);
  if (!walkableCell(nav, col, row)) return false;
  const dx = x1 - x0;
  const dz = z1 - z0;
  const stepX = Math.sign(dx);
  const stepZ = Math.sign(dz);
  const tDeltaX = stepX !== 0 ? 1 / Math.abs(dx) : Infinity;
  const tDeltaZ = stepZ !== 0 ? 1 / Math.abs(dz) : Infinity;
  let tMaxX = stepX > 0 ? (col + 1 - x0) / dx : stepX < 0 ? (x0 - col) / -dx : Infinity;
  let tMaxZ = stepZ > 0 ? (row + 1 - z0) / dz : stepZ < 0 ? (z0 - row) / -dz : Infinity;
  while (col !== endCol || row !== endRow) {
    const canX = col !== endCol;
    const canZ = row !== endRow;
    if (canX && (!canZ || tMaxX < tMaxZ - 1e-12)) {
      col += stepX;
      tMaxX += tDeltaX;
    } else if (canZ && (!canX || tMaxZ < tMaxX - 1e-12)) {
      row += stepZ;
      tMaxZ += tDeltaZ;
    } else {
      if (!walkableCell(nav, col + stepX, row) || !walkableCell(nav, col, row + stepZ))
        return false;
      col += stepX;
      row += stepZ;
      tMaxX += tDeltaX;
      tMaxZ += tDeltaZ;
    }
    if (!walkableCell(nav, col, row)) return false;
  }
  return true;
}

const polylineLength = (points: readonly Point[]) =>
  points.reduce(
    (sum, p, i) =>
      i === 0
        ? 0
        : sum + Math.hypot(p.x - (points[i - 1] as Point).x, p.z - (points[i - 1] as Point).z),
    0,
  );

/** Shortest smoothed path from `from` to `to` as the sim plans it (unbounded search). */
function planReference(nav: DecodedNav, from: Point, to: Point): Planned | null {
  const cellOf = (p: Point) =>
    Math.floor(p.z / nav.cellSize) * nav.cols + Math.floor(p.x / nav.cellSize);
  const cells = findCells(nav, cellOf(from), cellOf(to));
  if (!cells) return null;
  const centre = (index: number): Point => {
    const col = index % nav.cols;
    return { x: (col + 0.5) * nav.cellSize, z: ((index - col) / nav.cols + 0.5) * nav.cellSize };
  };
  const centres = cells.map(centre);
  let gridLength = 0;
  for (let i = 1; i < cells.length; i++) {
    const diagonal = (cells[i] as number) - (cells[i - 1] as number);
    gridLength +=
      Math.abs(diagonal) === 1 || Math.abs(diagonal) === nav.cols
        ? nav.cellSize
        : nav.cellSize * Math.SQRT2;
  }
  const result: Point[] = [{ ...from }];
  const push = (p: Point) => {
    const last = result[result.length - 1] as Point;
    if (last.x !== p.x || last.z !== p.z) result.push({ ...p });
  };
  let anchor: Point = from;
  let anchorIndex = -1;
  let k = 1;
  while (k < centres.length) {
    if (lineOfSight(nav, anchor, centres[k] as Point)) {
      k += 1;
      continue;
    }
    const keepIndex = k - 1 > anchorIndex ? k - 1 : k;
    const keep = centres[keepIndex] as Point;
    push(keep);
    anchor = keep;
    anchorIndex = keepIndex;
    if (keepIndex === k) k += 1;
  }
  const lastIndex = centres.length - 1;
  if (lastIndex > anchorIndex && !lineOfSight(nav, anchor, to)) push(centres[lastIndex] as Point);
  const last = result[result.length - 1] as Point;
  if (result.length === 1 || last.x !== to.x || last.z !== to.z) result.push({ ...to });
  return { points: result, length: polylineLength(result), gridLength };
}

/** E2E `play` target pairs (tools/e2e/src/play.ts, M4.2.md §10). */
const PARTIAL_PAIR = { from: PLAYER_SPAWN, to: { x: 20, z: 140 } } as const;
const DETOUR_PAIR = { from: { x: 28, z: 140 }, to: { x: 10, z: 140 } } as const;
/** content/balance.yaml movement (M4.2): walk limit and player search limit in metres. */
const MAX_PATH_LENGTH_M = 160;
const MAX_DETOUR_PATH_LENGTH_M = 200;
/** Margin around the limits so small scatter changes are noticed before they flip a result. */
const MARGIN_M = 4;
/** Player walking speed (balance.movement.player_speed_mps) for the walking-time claims of §5. */
const SPEED_MPS = 5;

describe('M4.2 routes on the generated map', () => {
  let nav: DecodedNav;
  beforeAll(() => {
    // M6.2: the committed map (index.test.ts asserts it equals a fresh generation).
    const committed = (file: string) =>
      readFileSync(resolve(import.meta.dirname, '../../../content/maps', file));
    // H1: the floors of the castle need the height field under them.
    const height = readHeightPng(committed(HEIGHT_IMAGE), HEIGHT_IMAGE, []);
    const result = importTiledMap(
      JSON.parse(committed(MAP_FILE).toString('utf8')),
      `maps/${MAP_FILE}`,
      'map.greenhollow',
      height ? { height } : {},
    );
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    nav = decodeNav(result.map);
  });

  it('partial pair: the shortest path is longer than the walk limit but within the detour limit', () => {
    const planned = planReference(nav, PARTIAL_PAIR.from, PARTIAL_PAIR.to);
    expect(planned).not.toBeNull();
    const straight = Math.hypot(
      PARTIAL_PAIR.to.x - PARTIAL_PAIR.from.x,
      PARTIAL_PAIR.to.z - PARTIAL_PAIR.from.z,
    );
    expect(straight).toBeLessThanOrEqual(80); // max_target_distance_m: not `too_far`
    expect(planned?.length).toBeGreaterThan(MAX_PATH_LENGTH_M + MARGIN_M);
    expect(planned?.length).toBeLessThan(MAX_DETOUR_PATH_LENGTH_M - MARGIN_M);
  });

  it('detour pair: the shortest path is longer than the detour limit', () => {
    const planned = planReference(nav, DETOUR_PAIR.from, DETOUR_PAIR.to);
    expect(planned).not.toBeNull();
    const straight = Math.hypot(
      DETOUR_PAIR.to.x - DETOUR_PAIR.from.x,
      DETOUR_PAIR.to.z - DETOUR_PAIR.from.z,
    );
    expect(straight).toBeLessThanOrEqual(80);
    expect(planned?.length).toBeGreaterThan(MAX_DETOUR_PATH_LENGTH_M + MARGIN_M);
  });

  it('the beginner meadow is about 20 s from the spawn', () => {
    const planned = planReference(nav, PLAYER_SPAWN, HONEY_MEADOW_CENTRE);
    expect(planned).not.toBeNull();
    expect((planned?.length ?? Infinity) / SPEED_MPS).toBeLessThan(25);
  });

  /** True when the polyline passes through the rect (sampled every 1 % of each segment). */
  const visits = (
    points: readonly Point[],
    area: { x0: number; z0: number; x1: number; z1: number },
  ) =>
    points.some((p, i) => {
      const prev = points[i - 1];
      if (!prev) return false;
      for (let t = 0; t <= 1; t += 0.01) {
        const x = prev.x + (p.x - prev.x) * t;
        const z = prev.z + (p.z - prev.z) * t;
        if (x >= area.x0 && x < area.x1 && z >= area.z0 && z < area.z1) return true;
      }
      return false;
    });
  const HOLLOW_WEST = { x: 166, z: 72 };

  it('the forest hollow is within 30 s of the spawn', () => {
    const planned = planReference(nav, PLAYER_SPAWN, HOLLOW_WEST);
    expect(planned).not.toBeNull();
    expect((planned?.length ?? Infinity) / SPEED_MPS).toBeLessThan(30);
  });

  it('from the beginner meadow the shortest way to the forest hollow is through the ford (< 20 s)', () => {
    const viaFord = planReference(nav, HONEY_MEADOW_CENTRE, HOLLOW_WEST);
    expect(viaFord).not.toBeNull();
    expect((viaFord?.length ?? Infinity) / SPEED_MPS).toBeLessThan(20);
    expect(visits(viaFord?.points ?? [], FORD)).toBe(true);
    expect(visits(viaFord?.points ?? [], BRIDGE)).toBe(false);
    // Without the ford the walk would be much longer (around through the bridge).
    const bridge = { x: 122.5, z: 136 };
    const viaBridge =
      (planReference(nav, HONEY_MEADOW_CENTRE, bridge)?.length ?? 0) +
      (planReference(nav, bridge, HOLLOW_WEST)?.length ?? 0);
    expect((viaFord?.length ?? Infinity) + 20).toBeLessThan(viaBridge);
  });
});
