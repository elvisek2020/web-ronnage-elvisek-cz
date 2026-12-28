/**
 * H1 (ADR 0102): what belongs together about `map.floors`. The server only knows open and closed cells, the client only heights, so
 * nothing else would notice a floor under the grass, a floor nobody can stand on, or a step one walks through the air.
 */
import {
  createFloorField,
  decodeHeightField,
  heightFieldAt,
  MAP_CELL_SIZE_M,
  MAX_FLOOR_STEP_M,
  type FloorField,
  type ZoneMap,
} from '@ronnage/content-schema';
import type { DecodedNav } from './zone-checks';

/** Land that stands out of a floor less than this is hidden by its boards (m). */
const SUNK_M = 0.05;

const CORNERS = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
] as const;

/** The floors of a map, for a check that treats the cells under them differently; without floors every answer is null. */
export const floorsOf = (map: Pick<ZoneMap, 'floors'>): FloorField => createFloorField(map.floors);

/** From the middle of a cell to its very corners, where a wall stops whoever leans on it (m). */
const CORNER_M = MAP_CELL_SIZE_M / 2 - 1 / 1024;

/** Problems of the floors: under the land, without an open cell, a hole at the edge of a cell, a step higher than `MAX_FLOOR_STEP_M`. */
export function checkFloors(
  map: ZoneMap,
  nav: DecodedNav,
  report: (message: string) => void,
): void {
  if (!map.floors || !map.height) return;
  const land = decodeHeightField(map.height);
  const floors = floorsOf(map);
  const { cellSize, cols, rows, blocked } = nav;
  const open = (col: number, row: number) =>
    col >= 0 && row >= 0 && col < cols && row < rows && blocked[row * cols + col] === 0;
  const middle = (index: number) => (index + 0.5) * cellSize;
  const heightOf = (col: number, row: number) => {
    const [x, z] = [middle(col), middle(row)];
    return floors.at(x, z) ?? heightFieldAt(land, x, z);
  };
  const sunk: string[] = [];
  const holes = new Set<string>();
  const steps = new Set<string>();
  map.floors.forEach(({ x, z, width, depth, room }, i) => {
    let stood = 0;
    const last = (edge: number) => Math.ceil(edge / cellSize - 0.5) - 1;
    for (let row = Math.ceil(z / cellSize - 0.5); row <= last(z + depth); row++) {
      for (let col = Math.ceil(x / cellSize - 0.5); col <= last(x + width); col++) {
        if (!open(col, row)) continue;
        stood++;
        const here = heightOf(col, row);
        const at = `(${middle(col)}, ${middle(row)})`;
        if (heightFieldAt(land, middle(col), middle(row)) > here + SUNK_M) sunk.push(at);
        for (const [dx, dz] of CORNERS) {
          const corner = floors.at(middle(col) + dx * CORNER_M, middle(row) + dz * CORNER_M);
          if (corner === null || Math.abs(corner - here) > MAX_FLOOR_STEP_M) holes.add(at);
        }
        for (const [dc, dr] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          if (!open(col + dc, row + dr)) continue;
          if (Math.abs(heightOf(col + dc, row + dr) - here) > MAX_FLOOR_STEP_M + 1e-6)
            steps.add(at);
        }
      }
    }
    if (stood === 0)
      report(
        `floors.${i}${room ? ` ("${room}")` : ''} has no walkable cell (nobody could ever stand on it)`,
      );
  });
  if (sunk.length > 0)
    report(`the land stands out of the floors at ${sunk.length} cell(s), first ${sunk[0]}`);
  const [hole] = holes;
  if (hole)
    report(`${holes.size} walkable cell(s) of the floors end before their edge, first ${hole}`);
  const [first] = steps;
  if (first)
    report(
      `${steps.size} walkable cell(s) of the floors lie more than ${MAX_FLOOR_STEP_M} m over or under the next one, first ${first}`,
    );
}
