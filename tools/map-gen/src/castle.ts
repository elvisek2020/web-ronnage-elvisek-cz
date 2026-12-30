/**
 * H1 (docs/milestones/H1.md, ADR 0102): the castle Strážov on the rock over Pobořená brána. The **last** step of the generator, after
 * the volcano: ./castle-rock levelled the snowy crag that stood there, and the plan of @ronnage/shared
 * (`castlePlaceAt`) says which cell is open. Whatever was painted before stays as it was: `HeightResult.bare` is the land without
 * the castle, and outside `CASTLE_LAND` only the way up to the outer gate is new.
 *
 * `placeCastle` only closes what the rock made steep, never opens land the plan does not name. The walls of the castle itself are drawn by
 * the client from the same plan; what stands here as props is what the old models can do: the ruined wall of the ward, garden, well, lime tree, waystone.
 */
import { MAX_WALKABLE_SLOPE } from '@ronnage/content-schema';
import {
  CASTLE,
  CASTLE_LAND,
  CASTLE_ROAD,
  CASTLE_WARD,
  CASTLE_WARD_SOLIDS,
  CASTLE_WAYSTONE,
  castlePlaceAt,
  inCastleRect,
} from '@ronnage/shared';
import { GROUND_INDEX, nearestOnPolyline, polylineBounds, type Canvas } from './canvas';
import { quadSlope } from './heights';
import { HEIGHT_SPACING_M, type HeightGrid } from './height-grid';
import type { Point } from './layout';
import type { PropSpec } from './prop-spec';
import { slopeAt, WALK_SLOPE } from './slope-rule';
import { facingDeg } from './south-canvas';
import { floodFrom } from './world';

/** What a `rock_large` closes at scale 1 (m), as `ROCK_LARGE_RADIUS_M` of ./index, which imports this file; the test compares the cells. */
const ROCK_LARGE_RADIUS_M = 1.5;

const G = GROUND_INDEX;
/** Level of the moat (m over the sea). */
const WATER = CASTLE.court + CASTLE.water;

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

/** The low wall of the garden in pieces of about 3 m, like those of Kotvín, over the cells the plan closed. */
const gardenWalls = (): PropSpec[] =>
  CASTLE_WARD_SOLIDS.filter(({ id }) => id.startsWith('garden_wall')).flatMap(
    ({ x0, z0, x1, z1 }) => {
      const [x, z] = [(x0 + x1) / 2, (z0 + z1) / 2];
      return x1 - x0 > z1 - z0
        ? gardenWall({ x: x0 + 0.2, z }, { x: x1 - 0.2, z })
        : gardenWall({ x, z: z0 + 0.2 }, { x, z: z1 - 0.2 });
    },
  );

function gardenWall(a: Point, b: Point): PropSpec[] {
  const alongX = Math.abs(b.x - a.x) >= Math.abs(b.z - a.z);
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const count = Math.max(1, Math.round(length / 3.4));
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

/** Reeds where the moat is shallow: along its western shore and under the lower end of the ward. In the water, so they close nothing. */
const moatBanks = (): PropSpec[] =>
  (
    [
      ...([[902, 547.5], [902.6, 549.4], [901.9, 551], [902.3, 557.8], [902.9, 559.6]] as const), // prettier-ignore
      ...([[902.2, 566.5], [902.8, 568.3], [903.4, 572.4], [905.2, 573.3], [907.4, 573.2]] as const), // prettier-ignore
      ...([
        [911.8, 572.9],
        [913.6, 572.6],
        [917.2, 572.2],
      ] as const),
    ] as const
  ).map(([x, z], k): PropSpec => ({
    ...{
      model: 'reeds',
      x,
      z,
      rotationDeg: (k * 97) % 360,
      scale: round2(0.8 + ((k * 5) % 4) * 0.12),
    },
  }));

const BOULDERS: readonly (PropSpec & { readonly scale: number })[] = [
  { model: 'rock_large', x: 996.6, z: 578, rotationDeg: 30, scale: 1.2 },
  { model: 'rock_large', x: 1000.8, z: 580, rotationDeg: 190, scale: 1.5 },
  { model: 'rock_large', x: 1004.2, z: 583, rotationDeg: 100, scale: 0.9 },
];

/** At the very end of the list of all props, so no older one changes its number. */
export const castleProps = (): PropSpec[] => [
  { model: 'well', x: CASTLE.x, z: CASTLE.z + 10, width: 2.6, depth: 2.6, height: 2.4 },
  // The old lime tree of the court.
  { model: 'tree_oak', x: CASTLE.x - 12.9, z: CASTLE.z + 3.7, rotationDeg: 40, scale: 1.5 },
  ...wardWalls(),
  ...gardenWalls(),
  ...moatBanks(),
  // The foot of the mountain that closed the strip in the east (./castle-rock): what came down with it lies on the level ground before it (on the
  // slope itself a boulder hangs in the air: a prop stands as high as the land under its middle), pines grow on the shelf over it.
  ...BOULDERS,
  { model: 'tree_pine', x: 1006.2, z: 561.5, rotationDeg: 75, scale: 0.95 },
  { model: 'tree_pine', x: 1009.4, z: 560.4, rotationDeg: 200, scale: 0.75 },
  { model: 'tree_pine', x: 1011.4, z: 557.4, rotationDeg: 310, scale: 0.85 },
  // The waystone looks to the gate; on paving it stands on steps, as in Kotvín. Behind everything older, for the reason above.
  {
    ...{ model: 'waystone', style: 'stone_base', x: CASTLE_WAYSTONE.x, z: CASTLE_WAYSTONE.z },
    rotationDeg: facingDeg(
      CASTLE.x - CASTLE_WAYSTONE.x,
      CASTLE.z + CASTLE.halfZ - CASTLE_WAYSTONE.z,
    ),
  },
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
  /** Of the cell alone: the ward is level up to the edge of the moat, and one walks there up to the edge. */
  const steepHere = (x: number, z: number): boolean => {
    const [gx, gz] = [
      grid.at(x + 0.25, z) - grid.at(x - 0.25, z),
      grid.at(x, z + 0.25) - grid.at(x, z - 0.25),
    ];
    return 2 * Math.hypot(gx, gz) > WALK_SLOPE;
  };
  whole.forRect(CASTLE_LAND, (index, x, z) => {
    const was = whole.blocked[index] as 0 | 1;
    switch (castlePlaceAt(x, z)) {
      case 'floor':
        return write(index, 0, G.cobble);
      case 'solid':
        return write(index, 1, inCastleRect(CASTLE_WARD, x, z) ? null : G.cobble);
      case 'moat':
        if (grid.at(x, z) < WATER) return write(index, 1, G.water);
        // Its banks: rock where they are steep, a meadow down to the water where they are not.
        return write(index, steep(x, z) ? 1 : 0, steep(x, z) ? G.rock : G.grass);
      case 'court':
        return write(index, steep(x, z) ? 1 : 0, G.cobble);
      case 'garden':
        return write(index, steep(x, z) ? 1 : 0, steep(x, z) ? G.rock : G.grass);
      case 'ward':
        if (!was && steepHere(x, z)) write(index, 1, G.rock);
        return;
      default:
        // The land around: as it was, and closed as rock where it became steep.
        if (!was && steep(x, z)) write(index, 1, G.rock);
    }
  });
  whole.forRect(polylineBounds(CASTLE_ROAD, 3), (index, x, z) => {
    const kept = whole.ground[index] === G.cobble || whole.ground[index] === G.rock;
    if (!whole.blocked[index] && !kept && roadDistance(x, z) <= ROAD_HALF_M)
      write(index, 0, G.dirt);
  });
  for (const { x, z, scale } of BOULDERS) {
    const r = ROCK_LARGE_RADIUS_M * scale;
    whole.forRect({ x0: x - r, z0: z - r, x1: x + r, z1: z + r }, (index, cx, cz) => {
      if (Math.hypot(cx - x, cz - z) <= r) write(index, 1, null);
    });
  }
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
