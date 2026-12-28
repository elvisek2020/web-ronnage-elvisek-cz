/**
 * H1 (ADR 0102, docs/milestones/H1.md): `map.floors`, floors that lie over the land: the battlements, the stairs and the rooms of
 * a castle. One place on the map carries one floor, never two above each other, and **the server knows nothing of heights**: which
 * cell is open is said by the grid alone. A floor only says how high somebody stands there.
 *
 * Who asks for the height under feet, light, marks or a click asks for the land **with** its floors; the camera asks for the land
 * without them, or it takes a battlement for a hill and sticks to the back of the character.
 *
 * A cell of the grid is open when its middle lies on a floor, and whoever may enter a cell may stand at its very edge. So a floor carries
 * **whole cells**, however its rectangle was drawn (`createFloorField`): else one leans on a parapet and falls through the last hand of it.
 *
 * content-build holds what belongs together (`tools/content-build/src/maps/floor-checks.ts`): a floor lies over the land and not in it,
 * and from an open cell of a floor one steps at most `MAX_FLOOR_STEP_M` up or down to the next one.
 */
import { z } from 'zod';
import { Positive } from './common';

/** Highest step between two open cells side by side of which one has a floor (m): a threshold, no wall. */
export const MAX_FLOOR_STEP_M = 0.75;
/** Cells of the grid (m): `MAP_CELL_SIZE_M` of ./maps, which reads this file. */
const CELL_M = 0.5;
/** Whoever is drawn a finger beside the edge still stands on the floor (m): places arrive in steps of 3 cm, and a walk is drawn between two of them. */
const EDGE_M = 0.05;
/** Floors of one map. A look goes through those of one square only (`createFloorField`). */
export const MAX_FLOORS_PER_MAP = 256;

export const MapFloorSchema = z.strictObject({
  /** Minimum corner (north-west) and size (m). */
  x: z.number(),
  z: z.number(),
  width: Positive,
  depth: Positive,
  /** Height over the sea (m), like the height field; of a ramp at its western or northern edge. */
  y: z.number(),
  /** Stairs: rises or falls evenly along the axis to `to` at the opposite edge. */
  ramp: z.strictObject({ axis: z.enum(['x', 'z']), to: z.number() }).optional(),
  /** Under a roof: the room this floor belongs to. Several floors may share one; absent = under the sky. */
  room: z
    .string()
    .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be snake_case')
    .optional(),
});
export type MapFloor = z.output<typeof MapFloorSchema>;

export interface FloorField {
  /** Height of the floor at a point (m over the sea), null where the land itself is the ground. */
  at(x: number, z: number): number | null;
  /** The room one stands in, null under the sky. */
  roomAt(x: number, z: number): string | null;
}

/** Height of one floor at a point; beside it as if it went on. */
export function floorHeight(floor: MapFloor, x: number, z: number): number {
  const { ramp, y } = floor;
  if (!ramp) return y;
  const share = ramp.axis === 'x' ? (x - floor.x) / floor.width : (z - floor.z) / floor.depth;
  return y + (ramp.to - y) * share;
}

/** Edge of the squares in which the floors are sorted (m). */
const SQUARE_M = 8;
const SQUARES = 4096;
const squareOf = (x: number, z: number) =>
  Math.floor(z / SQUARE_M) * SQUARES + Math.floor(x / SQUARE_M);

interface Carried {
  readonly floor: MapFloor;
  /** Borders of the cells whose middles lie on the floor (m). */
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}
/** Border of the first cell whose middle is not before `from`, and of the last whose middle is not behind `to`. */
const cellsOf = (from: number, to: number): [number, number] => [
  Math.ceil(from / CELL_M - 0.5) * CELL_M,
  Math.floor(to / CELL_M + 0.5) * CELL_M,
];

/**
 * The floors of a map to be asked for every figure of every frame. A floor carries the whole of every cell whose middle lies on it (a ramp
 * goes on as steep as it is) and nothing of any other. Where floors overlap the highest one counts (a landing over the end of its stairs, a
 * threshold over the court).
 */
export function createFloorField(floors: readonly MapFloor[] | undefined): FloorField {
  const squares = new Map<number, Carried[]>();
  for (const floor of floors ?? []) {
    const [x0, x1] = cellsOf(floor.x, floor.x + floor.width);
    const [z0, z1] = cellsOf(floor.z, floor.z + floor.depth);
    if (x0 >= x1 || z0 >= z1) continue;
    const carried: Carried = { floor, x0, z0, x1, z1 };
    const last = (edge: number) => Math.floor((edge + EDGE_M) / SQUARE_M);
    for (let sz = Math.floor((z0 - EDGE_M) / SQUARE_M); sz <= last(z1); sz++) {
      for (let sx = Math.floor((x0 - EDGE_M) / SQUARE_M); sx <= last(x1); sx++) {
        const key = sz * SQUARES + sx;
        const own = squares.get(key);
        if (own) own.push(carried);
        else squares.set(key, [carried]);
      }
    }
  }
  /** The highest floor at a point, `beside` = this far from its cells still counts; its height is left in `height`. */
  let height = 0;
  const highest = (own: readonly Carried[], x: number, z: number, beside: number) => {
    let best: MapFloor | null = null;
    for (const { floor, x0, z0, x1, z1 } of own) {
      if (x < x0 - beside || z < z0 - beside || x > x1 + beside || z > z1 + beside) continue;
      const y = floorHeight(floor, x, z);
      if (best !== null && y <= height) continue;
      best = floor;
      height = y;
    }
    return best;
  };
  const under = (x: number, z: number): MapFloor | null => {
    const own = squares.get(squareOf(x, z));
    return own === undefined ? null : (highest(own, x, z, 0) ?? highest(own, x, z, EDGE_M));
  };
  return {
    at: (x, z) => (under(x, z) === null ? null : height),
    roomAt: (x, z) => under(x, z)?.room ?? null,
  };
}
