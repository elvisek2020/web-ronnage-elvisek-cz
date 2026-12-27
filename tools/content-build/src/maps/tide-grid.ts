/**
 * P1 (ADR 0095, docs/milestones/T1.md §4.3): the layer `map.tide`. The game keeps a height only every 4 m and draws straight lines between them, so the
 * bands the generator held are no longer exact: what slows a player must follow from the compiled heights, or he would wade over dry sand. How far the
 * sea rises is written at the same samples. Pure.
 */
import {
  decodeGroundRuns,
  decodeHeightField,
  encodeGroundRuns,
  heightFieldAt,
  TIDE_KINDS,
  TIDE_RISE_SCALE,
  type GroundType,
  type TideGrid,
  type TideKind,
  type TideRules,
  type ZoneMap,
  type ZoneTide,
} from '@ronnage/content-schema';

/** The bottom of the sea and what the water does over it. */
const KIND_OF: Partial<Readonly<Record<GroundType, TideKind>>> = {
  tideflat: 'shoal',
  gully: 'gully',
};

const ease = (t: number): number => {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
};

/** Null when the map has no heights or none of the two ground types. */
export function compileTideGrid(
  { ground, height }: Pick<ZoneMap, 'ground' | 'height'>,
  { reach, sea_m: [low, high] }: Pick<ZoneTide, 'reach' | 'sea_m'>,
  { wade_from_m }: Pick<TideRules, 'wade_from_m'>,
): TideGrid | null {
  if (!height) return null;
  const { cell_size_m: cell, cols, palette, rows } = ground;
  const codes = palette.map((type) => TIDE_KINDS.indexOf(KIND_OF[type] ?? 'none'));
  const kinds = decodeGroundRuns(ground.runs, cols * rows).map((type) => codes[type] as number);
  if (!kinds.some((kind) => kind > 0)) return null;

  const { cols: riseCols, rows: riseRows, spacing_m: spacing } = height;
  const distance = distanceTo(kinds, cols, rows);
  const riseAt = (x: number, z: number): number => {
    const col = Math.min(cols - 1, Math.floor(x / cell));
    const row = Math.min(rows - 1, Math.floor(z / cell));
    const metres = (distance[row * cols + col] as number) * cell;
    const near = ease((reach.none_m - metres) / (reach.none_m - reach.full_m));
    const [from, to] = reach.north_z ?? [-1, 0];
    return Math.round(near * ease((z - from) / (to - from)) * TIDE_RISE_SCALE);
  };
  const rise = Uint8Array.from({ length: riseCols * riseRows }, (_, i) =>
    riseAt((i % riseCols) * spacing, Math.floor(i / riseCols) * spacing),
  );

  // From here on only what the game knows too: heights and rise at the samples.
  const heights = decodeHeightField(height);
  const arrives = { ...heights, heights: Float32Array.from(rise) };
  for (let index = 0; index < kinds.length; index++) {
    if (kinds[index] === 0) continue;
    const x = ((index % cols) + 0.5) * cell;
    const z = (Math.floor(index / cols) + 0.5) * cell;
    const highWater = low + ((high - low) * heightFieldAt(arrives, x, z)) / TIDE_RISE_SCALE;
    if (highWater - heightFieldAt(heights, x, z) < wade_from_m) kinds[index] = 0;
  }
  return {
    ...{ cell_size_m: cell, cols, rows, runs: encodeGroundRuns(kinds) },
    rise: { cols: riseCols, rows: riseRows, runs: encodeGroundRuns(rise) },
  };
}

/**
 * Exact distance (cells) from every cell to the nearest one that is not 0, `Infinity` without any: along the columns first, then the lower envelope of the
 * parabolas along each row (Felzenszwalb, Huttenlocher).
 */
function distanceTo(cells: Uint8Array, cols: number, rows: number): Float64Array {
  const out = Float64Array.from(cells, (cell) => (cell > 0 ? 0 : Number.POSITIVE_INFINITY));
  const at = (col: number, row: number) => out[row * cols + col] as number;
  for (let col = 0; col < cols; col++) {
    for (let row = 1; row < rows; row++)
      out[row * cols + col] = Math.min(at(col, row), at(col, row - 1) + 1);
    for (let row = rows - 2; row >= 0; row--)
      out[row * cols + col] = Math.min(at(col, row), at(col, row + 1) + 1);
  }
  const roots = new Int32Array(cols);
  const starts = new Float64Array(cols + 1);
  for (let row = 0; row < rows; row++) {
    const squares = Float64Array.from({ length: cols }, (_, col) => at(col, row) ** 2);
    let last = -1;
    for (let col = 0; col < cols; col++) {
      const square = squares[col] as number;
      if (square === Number.POSITIVE_INFINITY) continue;
      let start = Number.NEGATIVE_INFINITY;
      while (last >= 0) {
        const root = roots[last] as number;
        start = (square + col * col - (squares[root] as number) - root * root) / (2 * (col - root));
        if (start > (starts[last] as number)) break;
        last--;
        start = Number.NEGATIVE_INFINITY;
      }
      last++;
      roots[last] = col;
      starts[last] = start;
    }
    if (last < 0) continue;
    for (let col = 0, k = 0; col < cols; col++) {
      while (k < last && (starts[k + 1] as number) < col) k++;
      const root = roots[k] as number;
      out[row * cols + col] = Math.sqrt((col - root) ** 2 + (squares[root] as number));
    }
  }
  return out;
}
