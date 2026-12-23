/**
 * M6.3 bed of a harbour beside its masonry (docs/modules/client-render-world.md, "Pobřeží"). The height
 * field has one sample every 4 m, so beside a quay or the ramp of a pier the ground slopes into the
 * water over several metres and stuck out of the walls as a paved wedge with pale foam. The drawn bed
 * falls away right behind the masonry instead. Only blocked ground at least `CLEAR_M` from every
 * walkable cell moves: figures never stand on it. Pure (tested).
 */
import type { CollisionGrid } from '@ronnage/shared';
import type { GroundField } from './ground-palette';
import type { SeaField } from './sea-field';

/** Drawn bed beside the masonry (m, world height). */
export const HARBOUR_BED_M = -4;
/** Vertices this near to paving or planks belong to the harbour (cells of 1 m). */
const REACH_CELLS = 5;
/** Walkable cells keep the ground around them (m). */
const CLEAR_M = 1.6;

export function dropHarbourBed(
  cosmetic: Float32Array,
  ground: GroundField,
  sea: SeaField,
  collision: CollisionGrid,
  fieldAt: (x: number, z: number) => number,
): void {
  const { cols, rows, cellSize, palette, cells } = ground;
  const built = palette.map((type) => type === 'cobble' || type === 'boardwalk');
  const type = (col: number, row: number): boolean =>
    col >= 0 && row >= 0 && col < cols && row < rows && built[cells[row * cols + col] as number]!;
  const walkable = (x: number, z: number): boolean => {
    const c0 = Math.max(0, Math.floor((x - CLEAR_M) / collision.cellSize));
    const c1 = Math.min(collision.cols - 1, Math.floor((x + CLEAR_M) / collision.cellSize));
    const r0 = Math.max(0, Math.floor((z - CLEAR_M) / collision.cellSize));
    const r1 = Math.min(collision.rows - 1, Math.floor((z + CLEAR_M) / collision.cellSize));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) if (!collision.blocked[r * collision.cols + c]) return true;
    }
    return false;
  };
  const stride = cols + 1;
  for (let j = 0; j < sea.rows; j++) {
    const iz = sea.row0 + j;
    for (let ix = 0; ix < sea.stride; ix++) {
      const i = j * sea.stride + ix;
      if ((sea.weight[i] as number) <= 0 || (sea.distance[i] as number) > REACH_CELLS) continue;
      let harbour = false;
      for (let dz = -REACH_CELLS; dz < REACH_CELLS && !harbour; dz++) {
        for (let dx = -REACH_CELLS; dx < REACH_CELLS && !harbour; dx++) {
          harbour = type(ix + dx, iz + dz);
        }
      }
      if (!harbour) continue;
      const x = ix * cellSize;
      const z = iz * cellSize;
      const drop = HARBOUR_BED_M - fieldAt(x, z);
      const v = iz * stride + ix;
      if (drop >= (cosmetic[v] as number) || walkable(x, z)) continue;
      cosmetic[v] = drop;
    }
  }
}
