/**
 * M4.17: water runs on under bridges and piers. The map paints `bridge` and `boardwalk` over the water, so the
 * surface ended in a round cap before every bridge and the boards of a pier stood on a tongue of dry sand. Cells
 * under a deck with water on both sides count as a ford for the water of the client: one surface on the river's own
 * level, a bed under it. H1: a bridge of the castle is a floor of the map (`map.floors`) and works the same. Collision, walking height and the ground type under the feet stay with the deck. Pure.
 */
import type { MapFloor, MapProp } from '@ronnage/content-schema';
import type { GroundField } from './ground-palette';
import type { SeaField } from './sea-field';

/** Models one walks over, with the depth a prop has without one (m). */
const DECKS: Readonly<Partial<Record<MapProp['model'], number>>> = { bridge: 6, dock: 3 };
/** How far one looks along a deck for the water beside it (cells). */
const REACH = 9;
/** Eight lines through a cell; a point beside a straight river sees its water only on one side of each. */
const LINES = Array.from({ length: 8 }, (_, k) => {
  const angle = (k * Math.PI) / 8;
  return [Math.cos(angle), Math.sin(angle)] as const;
});

/** 1 = a cell of a bridge or pier the water runs under; null without any. */
export function coveredWater(
  ground: GroundField,
  props: readonly MapProp[],
  sea: SeaField | null = null,
  floors: readonly MapFloor[] = [],
): Uint8Array | null {
  const { cols, rows, cells, cellSize, palette } = ground;
  const deck = palette.map((type) => type === 'bridge' || type === 'boardwalk');
  const wet = palette.map((type) => type === 'water' || type === 'ford');
  const under: number[] = [];
  const seen = new Set<number>();
  for (const prop of props) {
    const depth = DECKS[prop.model];
    if (depth === undefined) continue;
    // Both models: the longer side lies along the way.
    const w = (prop.width ?? 13) / 2 + 0.5;
    const d = (prop.depth ?? depth) / 2 + 1;
    const [cos, sin] = [Math.cos(prop.rot), Math.sin(prop.rot)];
    const reach = Math.ceil(Math.hypot(w, d) / cellSize);
    const [c0, r0] = [Math.floor(prop.x / cellSize), Math.floor(prop.z / cellSize)];
    for (let row = Math.max(0, r0 - reach); row <= Math.min(rows - 1, r0 + reach); row++) {
      for (let col = Math.max(0, c0 - reach); col <= Math.min(cols - 1, c0 + reach); col++) {
        const i = row * cols + col;
        if (!deck[cells[i] as number] || seen.has(i)) continue;
        const [x, z] = [(col + 0.5) * cellSize - prop.x, (row + 0.5) * cellSize - prop.z];
        if (Math.abs(x * cos - z * sin) > w || Math.abs(x * sin + z * cos) > d) continue;
        // The open sea has its own rules for masonry and piers (`water-surfaces.ts`).
        if (sea && row >= sea.row0 && (sea.weight[(row - sea.row0) * sea.stride + col] ?? 0) > 0)
          continue;
        seen.add(i);
        under.push(i);
      }
    }
  }
  // Floors that cross water; the others find none on both sides.
  const floor = new Set<number>();
  for (const { x, z, width, depth } of floors)
    for (let row = Math.floor(z / cellSize); row < (z + depth) / cellSize; row++)
      for (let col = Math.floor(x / cellSize); col < (x + width) / cellSize; col++) {
        const i = row * cols + col;
        if (wet[cells[i] as number] || seen.has(i)) continue;
        seen.add(i);
        floor.add(i);
        under.push(i);
      }
  if (under.length === 0) return null;
  const meetsWater = (i: number, dx: number, dz: number): boolean => {
    const col = (i % cols) + 0.5;
    const row = Math.floor(i / cols) + 0.5;
    for (let s = 1; s <= REACH; s += 0.5) {
      const c = Math.floor(col + dx * s);
      const r = Math.floor(row + dz * s);
      if (c < 0 || r < 0 || c >= cols || r >= rows) return false;
      const type = cells[r * cols + c] as number;
      if (wet[type]) return true;
      if (!deck[type] && !floor.has(r * cols + c)) return false;
    }
    return false;
  };
  const out = new Uint8Array(cells.length);
  let count = 0;
  for (const i of under) {
    if (!LINES.some(([dx, dz]) => meetsWater(i, dx, dz) && meetsWater(i, -dx, -dz))) continue;
    out[i] = 1;
    count++;
  }
  return count > 0 ? out : null;
}

/** The ground as the water sees it: covered cells are a ford. The same object without any. */
export function groundUnderDecks(ground: GroundField, covered: Uint8Array | null): GroundField {
  if (!covered) return ground;
  const palette = ground.palette.includes('ford')
    ? ground.palette
    : ([...ground.palette, 'ford'] as const);
  const ford = palette.indexOf('ford');
  const cells = ground.cells.slice();
  covered.forEach((on, i) => {
    if (on) cells[i] = ford;
  });
  return { ...ground, palette, cells };
}
