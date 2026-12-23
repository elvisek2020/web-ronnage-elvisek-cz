/**
 * Walk targets of the bots from the content bundle's navigation grid (docs/milestones/M2.md §8.2,
 * cell convention §4.2): cell (col, row) covers x in [col * size, (col + 1) * size), z alike; a
 * zone without a map is fully walkable. Targets come from the part of the map connected to the
 * zone spawn point, so bots do not aim at enclosed spots. Pure.
 */
import { decodeBlockedRuns, MAP_CELL_SIZE_M, type ContentBundle } from '@ronnage/content-schema';

export interface BotGrid {
  readonly zoneId: string;
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  readonly width: number;
  readonly depth: number;
  readonly spawn: { readonly x: number; readonly z: number };
  /** One byte per cell: 1 = walkable and connected to the spawn point (4-neighbour flood fill). */
  readonly reachable: Uint8Array;
}

export interface Point {
  x: number;
  z: number;
}

/** Uniform float in [0, 1). */
export type Random = () => number;

/** mulberry32: small seeded PRNG so a bot's walk is reproducible from its index. */
export function seededRandom(seed: number): Random {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

/** Cell index of (x, z), -1 outside the zone or for non-finite input. */
export function cellIndex(grid: BotGrid, x: number, z: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return -1;
  if (x < 0 || z < 0 || x > grid.width || z > grid.depth) return -1;
  const col = Math.min(Math.floor(x / grid.cellSize), grid.cols - 1);
  const row = Math.min(Math.floor(z / grid.cellSize), grid.rows - 1);
  return row * grid.cols + col;
}

export function isReachable(grid: BotGrid, x: number, z: number): boolean {
  const index = cellIndex(grid, x, z);
  return index >= 0 && grid.reachable[index] === 1;
}

function floodFill(blocked: Uint8Array, cols: number, rows: number, start: number): Uint8Array {
  const reachable = new Uint8Array(cols * rows);
  if (start < 0 || blocked[start] !== 0) return reachable;
  const stack = new Int32Array(cols * rows);
  let top = 0;
  stack[top++] = start;
  reachable[start] = 1;
  while (top > 0) {
    const index = stack[--top] as number;
    const col = index % cols;
    const neighbours = [
      col > 0 ? index - 1 : -1,
      col < cols - 1 ? index + 1 : -1,
      index >= cols ? index - cols : -1,
      index < cols * (rows - 1) ? index + cols : -1,
    ];
    for (const next of neighbours) {
      if (next >= 0 && reachable[next] === 0 && blocked[next] === 0) {
        reachable[next] = 1;
        stack[top++] = next;
      }
    }
  }
  return reachable;
}

export class BundleZoneError extends Error {
  override name = 'BundleZoneError';
}

/** Grid of `zoneId` from the bundle; throws BundleZoneError when the bundle does not know it. */
export function botGridFor(content: ContentBundle, zoneId: string): BotGrid {
  const zone = Object.hasOwn(content.zones, zoneId) ? content.zones[zoneId] : undefined;
  if (!zone) {
    throw new BundleZoneError(
      `zone ${zoneId} is not in the content bundle (rebuild it: pnpm content:build)`,
    );
  }
  const { width, depth } = zone.size;
  let cols: number;
  let rows: number;
  let cellSize: number;
  let blocked: Uint8Array;
  if (zone.map === undefined) {
    cellSize = MAP_CELL_SIZE_M;
    cols = Math.ceil(width / cellSize);
    rows = Math.ceil(depth / cellSize);
    blocked = new Uint8Array(cols * rows);
  } else {
    const map = Object.hasOwn(content.maps, zone.map) ? content.maps[zone.map] : undefined;
    if (!map) throw new BundleZoneError(`zone ${zoneId} references the missing map ${zone.map}`);
    ({ cols, rows, cell_size_m: cellSize } = map.nav);
    blocked = decodeBlockedRuns(map.nav.blocked_runs, cols * rows);
  }
  const spawn = { x: zone.spawn_point.x, z: zone.spawn_point.z };
  const partial = { zoneId, cols, rows, cellSize, width, depth, spawn, reachable: blocked };
  const start = cellIndex(partial, spawn.x, spawn.z);
  return { ...partial, reachable: floodFill(blocked, cols, rows, start) };
}

export interface TargetOptions {
  radiusM: number;
  /** Targets closer than this are skipped (default 3 m). */
  minDistanceM?: number;
  /** Random tries before falling back to the spawn point (default 24). */
  attempts?: number;
}

/**
 * Random reachable point in the disc of `radiusM` around `from`, at least `minDistanceM` away.
 * Falls back to the zone spawn point (a bot stuck in a corner walks home) when no try succeeds.
 */
export function pickWalkTarget(
  grid: BotGrid,
  from: Point,
  random: Random,
  options: TargetOptions,
): Point {
  const { radiusM } = options;
  const minD2 = (options.minDistanceM ?? 3) ** 2;
  const attempts = options.attempts ?? 24;
  for (let i = 0; i < attempts; i++) {
    const dx = (random() * 2 - 1) * radiusM;
    const dz = (random() * 2 - 1) * radiusM;
    const d2 = dx * dx + dz * dz;
    if (d2 > radiusM * radiusM || d2 < minD2) continue;
    const x = round3(from.x + dx);
    const z = round3(from.z + dz);
    if (isReachable(grid, x, z)) return { x, z };
  }
  return { ...grid.spawn };
}

/** M4.15 `--far`: a destination nearer than this is no long walk. */
const FAR_MIN_DISTANCE_M = 120;

/**
 * M4.15 `--far` (ADR 0048): reachable destinations over the whole zone: every waystone and the
 * reachable point nearest to the centre of every area (areas with a blocked centre are skipped).
 */
export function farTargetsOf(content: ContentBundle, grid: BotGrid): Point[] {
  const zone = content.zones[grid.zoneId];
  if (!zone) return [];
  const targets: Point[] = [];
  for (const stone of zone.waystones ?? []) targets.push({ x: stone.x, z: stone.z });
  for (const { rect } of zone.areas) {
    targets.push({ x: rect.x + rect.width / 2, z: rect.z + rect.depth / 2 });
  }
  return targets.filter((target) => isReachable(grid, target.x, target.z));
}

/** Random far destination, at least `FAR_MIN_DISTANCE_M` away when there is any. */
export function pickFarTarget(targets: readonly Point[], from: Point, random: Random): Point {
  const far = targets.filter((t) => Math.hypot(t.x - from.x, t.z - from.z) >= FAR_MIN_DISTANCE_M);
  const list = far.length > 0 ? far : targets;
  return list[Math.min(list.length - 1, Math.floor(random() * list.length))] ?? from;
}

/** Millimetre precision keeps the wire payload short. */
function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}
