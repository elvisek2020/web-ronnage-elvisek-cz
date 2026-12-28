/**
 * H1 (docs/milestones/H1.md, ADR 0102): the castle Strážov on the rock over Pobořená brána. The **last** step of the generator, after
 * the volcano: ./castle-rock levelled the snowy crag that stood there, and the plan of @ronnage/shared
 * (`castlePlaceAt`) says which cell is open. Whatever was painted before stays as it was: `HeightResult.bare` is the land without
 * the castle, and outside `CASTLE_LAND` only the way up to the outer gate is new.
 *
 * `placeCastle` only closes what the rock made steep, never opens land the plan does not name. The walls of the castle itself are drawn by
 * the client from the same plan; what stands here as props is what the old models can do: the ruined wall of the ward, garden, well, lime tree.
 */
import { MAX_WALKABLE_SLOPE } from '@ronnage/content-schema';
import {
  CASTLE,
  CASTLE_LAND,
  CASTLE_MOAT,
  CASTLE_ROAD,
  CASTLE_WARD_SOLIDS,
  castlePlaceAt,
} from '@ronnage/shared';
import { GROUND_INDEX, nearestOnPolyline, polylineBounds, type Canvas } from './canvas';
import { quadSlope } from './heights';
import { HEIGHT_SPACING_M, type HeightGrid } from './height-grid';
import type { Point } from './layout';
import type { PropSpec } from './prop-spec';
import { slopeAt, WALK_SLOPE } from './slope-rule';
import { floodFrom } from './world';

const G = GROUND_INDEX;

/** Half the trodden way up (m). */
const ROAD_HALF_M = 1.6;
const roadDistance = (x: number, z: number) => nearestOnPolyline(CASTLE_ROAD, x, z).distance;

/** The ruined wall of the ward and the outer gate: pieces of the walls of Pobořená brána, at most this long (m). */
const PIECE_M = 9;
const WALL_HEIGHTS_M = [3.6, 2.8, 4.2, 3.2] as const;

const round2 = (value: number) => Math.round(value * 100) / 100;

function wardWalls(): PropSpec[] {
  const props: PropSpec[] = [];
  for (const { id, x0, z0, x1, z1 } of CASTLE_WARD_SOLIDS) {
    const gate = id.startsWith('outer_gate');
    if (!gate && !id.startsWith('ward_wall')) continue;
    const alongX = x1 - x0 > z1 - z0;
    const length = alongX ? x1 - x0 : z1 - z0;
    const depth = alongX ? z1 - z0 : x1 - x0;
    const count = Math.ceil(length / PIECE_M);
    for (let k = 0; k < count; k++) {
      const middle = ((k + 0.5) * length) / count;
      props.push({
        model: 'fortress_wall',
        x: round2(alongX ? x0 + middle : (x0 + x1) / 2),
        z: round2(alongX ? (z0 + z1) / 2 : z0 + middle),
        ...(alongX ? {} : { rotationDeg: 90 }),
        width: round2(length / count),
        depth: round2(depth),
        height: gate ? 5.4 : WALL_HEIGHTS_M[(props.length * 3) % 4],
      });
    }
  }
  return props;
}

/** A low garden wall in pieces of about 4 m, like those of Kotvín. Its cells are closed by the plan (the moat around the garden). */
function gardenWall(a: Point, b: Point): PropSpec[] {
  const alongX = Math.abs(b.x - a.x) >= Math.abs(b.z - a.z);
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const count = Math.max(1, Math.round(length / 4.4));
  return Array.from({ length: count }, (_, k): PropSpec => {
    const t = (k + 0.5) / count;
    return {
      ...{ model: 'hedge', style: 'stone_base' },
      x: round2(a.x + (b.x - a.x) * t),
      z: round2(a.z + (b.z - a.z) * t),
      ...(alongX ? {} : { rotationDeg: 90 }),
      ...{ width: round2(length / count), depth: 0.6, height: 0.85 },
    };
  });
}

/** At the very end of the list of all props, so no older one changes its number. */
export const castleProps = (): PropSpec[] => [
  { model: 'well', x: CASTLE.x, z: CASTLE.z + 10, width: 2.6, depth: 2.6, height: 2.4 },
  // The old lime tree of the court.
  { model: 'tree_oak', x: CASTLE.x - 12.9, z: CASTLE.z + 3.7, rotationDeg: 40, scale: 1.5 },
  ...wardWalls(),
  // The garden in the moat: its two ends and the side of the ward, open where one walks in.
  ...gardenWall({ x: 909, z: 561.5 }, { x: 909, z: 575 }),
  ...gardenWall({ x: 916.4, z: 572.6 }, { x: 946.4, z: 572.6 }),
  ...gardenWall({ x: 946.5, z: 562 }, { x: 946.5, z: 573 }),
];

/** Opens and closes the cells of the plan in every canvas that holds them. Throws where the land of the plan does not hang together. */
export function placeCastle(
  canvases: readonly Canvas[],
  grid: HeightGrid,
  spawn: Point,
): PropSpec[] {
  const [whole] = canvases;
  if (!whole) return [];
  const write = (index: number, blocked: 0 | 1, ground: number | null) => {
    for (const canvas of canvases) {
      if (index >= canvas.blocked.length) continue;
      canvas.blocked[index] = blocked;
      if (ground !== null) canvas.ground[index] = ground;
    }
  };
  /** content-build refuses open cells in such a quad, and what is steeper than `WALK_SLOPE` looks like a wall. */
  const steep = (x: number, z: number): boolean => {
    const [i, j] = [Math.floor(x / HEIGHT_SPACING_M), Math.floor(z / HEIGHT_SPACING_M)];
    return quadSlope(grid, i, j) > MAX_WALKABLE_SLOPE || slopeAt(grid, x, z) > WALK_SLOPE;
  };
  whole.forRect(CASTLE_LAND, (index, x, z) => {
    const was = whole.blocked[index] as 0 | 1;
    switch (castlePlaceAt(x, z)) {
      case 'floor':
        return write(index, 0, G.cobble);
      case 'solid':
        return write(index, 1, z > CASTLE_MOAT.z1 ? null : z > CASTLE_MOAT.z0 ? G.rock : G.cobble);
      case 'court':
        return write(index, steep(x, z) ? 1 : 0, G.cobble);
      case 'garden':
        return write(index, steep(x, z) ? 1 : 0, steep(x, z) ? G.rock : G.grass);
      default:
        // The ward and the land around: as it was, and closed as rock where it became steep.
        if (!was && steep(x, z)) write(index, 1, G.rock);
    }
  });
  whole.forRect(polylineBounds(CASTLE_ROAD, 3), (index, x, z) => {
    const kept = whole.ground[index] === G.cobble || whole.ground[index] === G.rock;
    if (!whole.blocked[index] && !kept && roadDistance(x, z) <= ROAD_HALF_M)
      write(index, 0, G.dirt);
  });
  closePockets(whole, write, spawn);
  return castleProps();
}

/** What nobody reaches any more is rock; every open cell of the plan must be reached. */
function closePockets(
  whole: Canvas,
  write: (index: number, blocked: 0 | 1, ground: number | null) => void,
  spawn: Point,
): void {
  const reached = floodFrom(whole, whole.indexAt(spawn.x, spawn.z));
  const lost: string[] = [];
  whole.forRect(CASTLE_LAND, (index, x, z) => {
    if (whole.blocked[index] || reached[index]) return;
    const place = castlePlaceAt(x, z);
    if (place === 'floor' || place === 'court') lost.push(`${place} ${x}, ${z}`);
    write(index, 1, G.rock);
  });
  if (lost.length > 0)
    throw new Error(`map-gen: nobody reaches the castle at ${lost.slice(0, 5).join(' | ')}`);
}
