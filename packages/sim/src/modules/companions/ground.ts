/**
 * Where a companion walks (docs/milestones/D2.md §3): the ground of the zone without what hurts, without what he refuses and, while the gullies run, without them.
 * For him all of it is a wall, so no search ever leads him in.
 */
import type { Companion, CompanionRules, ContentBundle, Zone } from '@ronnage/content-schema';
import { openTideGround, tideKindAt } from '@ronnage/shared';
import type { SimContext } from '../../core';
import {
  cellAt,
  cellCenter,
  hazardGridFor,
  isWalkable,
  navGridFor,
  navRegions,
  seaNowIn,
  type NavGrid,
  type Point2,
} from '../spatial';

interface Shape {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** Round the rectangle; a circle is a point with one. */
  radius: number;
}

interface Refused {
  readonly id: string;
  readonly shapes: readonly Shape[];
}

export interface CompanionGround {
  /** Everything he refuses, each grown by `waits_off_m`. */
  readonly refused: readonly Refused[];
  readonly still: NavGrid;
  /** While the gullies run. The same as `still` in a zone without them. */
  readonly running: NavGrid;
}

const metresTo = ({ x0, z0, x1, z1 }: Shape, { x, z }: Point2): number =>
  Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));

function shapesOf(
  content: ContentBundle,
  zone: Zone,
  { areas = [], bands = [] }: Companion['refuses'][number],
  offM: number,
): Shape[] {
  const box = (r: { x: number; z: number; width: number; depth: number }): Shape => ({
    x0: r.x,
    z0: r.z,
    x1: r.x + r.width,
    z1: r.z + r.depth,
    radius: offM,
  });
  const grounds = (zone.areas ?? []).filter(({ id }) => areas.includes(id));
  const mapAreas = zone.map === undefined ? [] : (content.maps[zone.map]?.areas ?? []);
  const camps = zone.spawns.filter(({ mob }) => {
    const band = content.mobs[mob]?.ai.pack_call?.band;
    return band !== undefined && bands.includes(band);
  });
  return [
    ...grounds.map(({ rect }) => box(rect)),
    ...camps.flatMap((spawn): Shape[] => {
      if (!('center' in spawn)) {
        return mapAreas.filter(({ name }) => name === spawn.area).map(box);
      }
      const { center, radius } = spawn;
      const [x, z] = [center.x, center.z];
      return [{ x0: x, z0: z, x1: x, z1: z, radius: radius + offM }];
    }),
  ];
}

/** Closes the cells of `at` inside the box that `isShut` says. */
function shut(
  grid: NavGrid,
  blocked: Uint8Array,
  box: { x0: number; z0: number; x1: number; z1: number },
  isShut: (at: Point2) => boolean,
): void {
  const { cellSize, cols, rows } = grid;
  const from = (m: number) => Math.max(0, Math.floor(m / cellSize));
  const to = (m: number, last: number) => Math.min(last, Math.floor(m / cellSize));
  for (let row = from(box.z0); row <= to(box.z1, rows - 1); row++) {
    for (let col = from(box.x0); col <= to(box.x1, cols - 1); col++) {
      if (isShut(cellCenter(grid, col, row))) blocked[row * cols + col] = 1;
    }
  }
}

function build(
  content: ContentBundle,
  zone: Zone,
  { refuses }: Companion,
  { waits_off_m: offM }: CompanionRules,
): CompanionGround {
  const nav = navGridFor(content, zone.id);
  const refused = refuses.map((refusal) => ({
    id: refusal.id,
    shapes: shapesOf(content, zone, refusal, offM),
  }));
  const blocked = nav.blocked.slice();
  hazardGridFor(content, zone.id)?.cells.forEach((code, cell) => {
    if (code > 0) blocked[cell] = 1;
  });
  for (const shape of refused.flatMap(({ shapes }) => shapes)) {
    const { x0, z0, x1, z1, radius } = shape;
    shut(
      nav,
      blocked,
      { x0: x0 - radius, z0: z0 - radius, x1: x1 + radius, z1: z1 + radius },
      (at) => metresTo(shape, at) <= radius,
    );
  }
  const still: NavGrid = { ...nav, blocked };
  const map = zone.map === undefined ? undefined : content.maps[zone.map];
  const { tide } = content.balance;
  const sea = map && zone.tide && tide ? openTideGround(map, zone.tide, tide) : null;
  if (!sea || sea.bounds.c1 < sea.bounds.c0) return { refused, still, running: still };
  const wet = blocked.slice();
  const { c0, r0, c1, r1 } = sea.bounds;
  const { cellSize } = sea;
  shut(
    nav,
    wet,
    { x0: c0 * cellSize, z0: r0 * cellSize, x1: (c1 + 1) * cellSize, z1: (r1 + 1) * cellSize },
    ({ x, z }) => tideKindAt(sea, x, z) === 'gully',
  );
  return { refused, still, running: { ...nav, blocked: wet } };
}

const grounds = new WeakMap<ContentBundle, Map<string, CompanionGround>>();

/** Built once per content and zone. */
export function groundFor(
  content: ContentBundle,
  zoneId: string,
  companion: Companion,
  rules: CompanionRules,
): CompanionGround | null {
  const byZone = grounds.get(content) ?? new Map<string, CompanionGround>();
  grounds.set(content, byZone);
  const zone = Object.hasOwn(content.zones, zoneId) ? content.zones[zoneId] : undefined;
  if (!zone) return null;
  let ground = byZone.get(zoneId);
  if (!ground) byZone.set(zoneId, (ground = build(content, zone, companion, rules)));
  return ground;
}

/** What he walks on in this tick. */
export const gridNow = (ctx: SimContext, zoneId: string, ground: CompanionGround): NavGrid =>
  (seaNowIn(ctx, zoneId)?.flow ?? 0) === 0 ? ground.still : ground.running;

/** The ground he refuses under a point, null = none; `moreM` farther out as well. */
export function refusalAt({ refused }: CompanionGround, at: Point2, moreM = 0): string | null {
  const hit = refused.find(({ shapes }) =>
    shapes.some((shape) => metresTo(shape, at) <= shape.radius + moreM),
  );
  return hit?.id ?? null;
}

/** The nearest open cell on the same piece of ground as `from`, within `radiusM`; undefined when there is none. Ties: the smaller index. */
function openCellNear(nav: NavGrid, grid: NavGrid, from: Point2, radiusM: number) {
  const { cellSize, cols, rows } = grid;
  const regions = navRegions(nav);
  const own = cellAt(nav, from.x, from.z);
  if (!own) return undefined;
  const region = regions[own.row * cols + own.col] as number;
  const span = Math.ceil(radiusM / cellSize);
  let best: number | undefined;
  let bestM = radiusM;
  for (let row = Math.max(0, own.row - span); row <= Math.min(rows - 1, own.row + span); row++) {
    for (let col = Math.max(0, own.col - span); col <= Math.min(cols - 1, own.col + span); col++) {
      const cell = row * cols + col;
      if (grid.blocked[cell] !== 0 || (region !== 0 && regions[cell] !== region)) continue;
      const { x, z } = cellCenter(grid, col, row);
      const metres = Math.hypot(x - from.x, z - from.z);
      if (metres < bestM) [best, bestM] = [cell, metres];
    }
  }
  return best;
}

/**
 * Where he turns up: ground his friend can be reached from, as far behind the friend as it goes within `radiusM`. Null when nothing around is open to him.
 * Every place it looks at hangs together with the friend's, so he never appears behind a wall.
 */
export function placeBehind(
  nav: NavGrid,
  grid: NavGrid,
  friend: Point2 & { readonly heading: number },
  radiusM: number,
): Point2 | null {
  const { cols, rows, blocked } = grid;
  const start = openCellNear(nav, grid, friend, radiusM);
  if (start === undefined) return null;
  const [backX, backZ] = [-Math.sin(friend.heading), -Math.cos(friend.heading)];
  const queue = [start];
  const seen = new Set(queue);
  let best: Point2 | null = null;
  let bestM = Number.NEGATIVE_INFINITY;
  for (const cell of queue) {
    const col = cell % cols;
    const row = (cell - col) / cols;
    const at = cellCenter(grid, col, row);
    const [dx, dz] = [at.x - friend.x, at.z - friend.z];
    if (cell !== start && Math.hypot(dx, dz) > radiusM) continue;
    const behindM = dx * backX + dz * backZ;
    if (behindM > bestM) [best, bestM] = [at, behindM];
    const next = [
      ...(col > 0 ? [cell - 1] : []),
      ...(col < cols - 1 ? [cell + 1] : []),
      ...(row > 0 ? [cell - cols] : []),
      ...(row < rows - 1 ? [cell + cols] : []),
    ];
    for (const other of next) {
      if (blocked[other] !== 0 || seen.has(other)) continue;
      seen.add(other);
      queue.push(other);
    }
  }
  return best;
}

/** One can be reached from the other on foot. */
export function hangTogether(nav: NavGrid, a: Point2, b: Point2): boolean {
  const regions = navRegions(nav);
  const [one, other] = [a, b].map(({ x, z }) => {
    const cell = cellAt(nav, x, z);
    return cell ? regions[cell.row * nav.cols + cell.col] : 0;
  });
  return one !== 0 && one === other;
}

export const isOpen = (grid: NavGrid, { x, z }: Point2): boolean => isWalkable(grid, x, z);
