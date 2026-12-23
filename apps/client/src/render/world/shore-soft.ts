/**
 * The smooth waterline (M6.2 round 2, M4.17): where water (fords included) meets land. One field for the
 * surface (`water-surfaces.ts`: its edge) and the bed (`terrain-heights.ts`: it falls from that edge), so no
 * wall of the 1 m grid shows between them. Pure.
 */
import { WATER_BED_Y, WATER_SURFACE_Y, type GroundField } from './ground-palette';

/** Soft value of the waterline. */
export const WATERLINE = 0.5;
/** Soft values at which the bed begins to fall and has reached its full depth. */
const BED_BEGIN = 0.2;
const BED_DEEP = 0.88;

/** Cells under water, fords included (1, land 0), blurred twice with a 3 × 3 box (≈ a Gaussian of 1.2 cells). */
export function softWater(ground: GroundField): Float32Array {
  const { cols, rows, cells, palette } = ground;
  const wet = palette.map((type) => type === 'water' || type === 'ford');
  let field = new Float32Array(cols * rows);
  if (!wet.includes(true)) return field;
  for (let i = 0; i < field.length; i++) field[i] = wet[cells[i] as number] ? 1 : 0;
  for (let pass = 0; pass < 2; pass++) {
    const tmp = new Float32Array(field.length);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        let sum = 0;
        let n = 0;
        for (let d = -1; d <= 1; d++) {
          const c = col + d;
          if (c < 0 || c >= cols) continue;
          sum += field[row * cols + c] as number;
          n++;
        }
        tmp[row * cols + col] = sum / n;
      }
    }
    const out = new Float32Array(field.length);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        let sum = 0;
        let n = 0;
        for (let d = -1; d <= 1; d++) {
          const r = row + d;
          if (r < 0 || r >= rows) continue;
          sum += tmp[r * cols + col] as number;
          n++;
        }
        out[row * cols + col] = sum / n;
      }
    }
    field = out;
  }
  return field;
}

/** Soft water value at vertex (ix, iz): the mean of its (up to) four cells. */
export function vertexSoft(
  soft: Float32Array,
  cols: number,
  rows: number,
  ix: number,
  iz: number,
): number {
  let sum = 0;
  let n = 0;
  for (let k = 0; k < 4; k++) {
    const col = ix - 1 + (k & 1);
    const row = iz - 1 + (k >> 1);
    if (col < 0 || row < 0 || col >= cols || row >= rows) continue;
    sum += soft[row * cols + col] as number;
    n++;
  }
  return n > 0 ? sum / n : 0;
}

/** Depth of the bed under the banks (m, ≤ 0): the water surface at the waterline, the stream bed in the middle. */
export function softBed(value: number): number {
  if (value <= BED_BEGIN) return 0;
  if (value < WATERLINE) return (WATER_SURFACE_Y * (value - BED_BEGIN)) / (WATERLINE - BED_BEGIN);
  const t = Math.min((value - WATERLINE) / (BED_DEEP - WATERLINE), 1);
  return WATER_SURFACE_Y + (WATER_BED_Y - WATER_SURFACE_Y) * t;
}
