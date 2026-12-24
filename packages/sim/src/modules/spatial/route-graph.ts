import type { NavGrid } from './nav';

/**
 * Coarse graph of one navigation grid (M4.15, ADR 0048, docs/modules/spatial.md): the grid is cut
 * into square tiles of `tileCells` cells; a NODE is one connected walkable part of a tile
 * (4-connectivity, exactly the connectivity of `movement`'s A*), an EDGE joins two parts that touch
 * across a tile border. Two walkable cells are connected in the grid if and only if their nodes
 * are connected in the graph, so the graph is exact about reachability; only lengths are estimates.
 *
 * Diagonal edges: parts of two diagonal tiles are joined too when BOTH ways round the common
 * corner exist (over either side tile). They add no reachability, but without them a diagonal walk
 * would be estimated as a staircase (up to 41 % too long).
 *
 * Node ids grow in tile scan order (row-major), then in cell scan order inside the tile, so the
 * graph is deterministic. All arrays are shared and read-only: never mutate them.
 */
export interface RouteGraph {
  readonly grid: NavGrid;
  /** Edge of a tile in cells. */
  readonly tileCells: number;
  /** Number of nodes. */
  readonly size: number;
  /** Node of every cell (row * cols + col), -1 for a blocked cell. */
  readonly nodeOfCell: Int32Array;
  /**
   * Representative point of a node in metres: centre of the part's cell nearest to its centroid
   * (ties: lower cell index), therefore always walkable. M4.18: harmless cells come first.
   */
  readonly x: Float64Array;
  readonly z: Float64Array;
  /** Edges of node `i`: `edgeTo[edgeStart[i] .. edgeStart[i + 1])`, ascending ids. */
  readonly edgeStart: Int32Array;
  readonly edgeTo: Int32Array;
  /** Distance of the two representatives in metres, parallel to `edgeTo`. */
  readonly edgeCost: Float64Array;
}

type GraphsByTile = Map<number, Map<Uint8Array | undefined, RouteGraph>>;
const graphCache = new WeakMap<NavGrid, GraphsByTile>();

/**
 * The coarse graph of `grid` with tiles of `tileCells` cells (integer >= 1). Built once per grid and
 * tile size (about 60 ms for a 2048 x 2048 grid; the server does it when the zone starts, not on the
 * first click) and cached like `navRegions`. M4.18: `hazard` (`HazardGrid.cells`) keeps the ends of the legs off ground
 * that hurts wherever a part has other cells.
 */
export function routeGraph(grid: NavGrid, tileCells: number, hazard?: Uint8Array): RouteGraph {
  if (!Number.isInteger(tileCells) || tileCells < 1) {
    throw new Error(`spatial.routeGraph: tileCells must be a positive integer, got ${tileCells}`);
  }
  let byTile = graphCache.get(grid);
  if (!byTile) {
    byTile = new Map();
    graphCache.set(grid, byTile);
  }
  let byHazard = byTile.get(tileCells);
  if (!byHazard) {
    byHazard = new Map();
    byTile.set(tileCells, byHazard);
  }
  let graph = byHazard.get(hazard);
  if (!graph) {
    graph = buildRouteGraph(grid, tileCells, hazard);
    byHazard.set(hazard, graph);
  }
  return graph;
}

function buildRouteGraph(grid: NavGrid, tileCells: number, hazard?: Uint8Array): RouteGraph {
  const { cols, rows, blocked, cellSize } = grid;
  const tileCols = Math.ceil(cols / tileCells);
  const tileRows = Math.ceil(rows / tileCells);
  const nodeOfCell = new Int32Array(cols * rows).fill(-1);
  /** Representative cell and tile of each node. */
  const cellOf: number[] = [];
  const tileOf: number[] = [];
  // Flood fill inside one tile: every cell is queued at most once.
  const queue = new Int32Array(tileCells * tileCells);

  for (let tileRow = 0; tileRow < tileRows; tileRow++) {
    for (let tileCol = 0; tileCol < tileCols; tileCol++) {
      const c0 = tileCol * tileCells;
      const r0 = tileRow * tileCells;
      const c1 = Math.min(c0 + tileCells, cols) - 1;
      const r1 = Math.min(r0 + tileCells, rows) - 1;
      for (let row = r0; row <= r1; row++) {
        for (let col = c0; col <= c1; col++) {
          const seed = row * cols + col;
          if (blocked[seed] !== 0 || nodeOfCell[seed] !== -1) continue;
          const node = cellOf.length;
          let head = 0;
          let tail = 0;
          let sumCol = 0;
          let sumRow = 0;
          const visit = (cell: number): void => {
            if (blocked[cell] !== 0 || nodeOfCell[cell] !== -1) return;
            nodeOfCell[cell] = node;
            queue[tail++] = cell;
          };
          visit(seed);
          while (head < tail) {
            const cell = queue[head++] as number;
            const c = cell % cols;
            const r = (cell - c) / cols;
            sumCol += c;
            sumRow += r;
            if (c > c0) visit(cell - 1);
            if (c < c1) visit(cell + 1);
            if (r > r0) visit(cell - cols);
            if (r < r1) visit(cell + cols);
          }
          const midCol = sumCol / tail;
          const midRow = sumRow / tail;
          let best = seed;
          let bestD2 = Number.POSITIVE_INFINITY;
          for (let i = 0; i < tail; i++) {
            const cell = queue[i] as number;
            const c = cell % cols;
            const dc = c - midCol;
            const dr = (cell - c) / cols - midRow;
            // Farther than any cell of the tile: such a cell only stands in when the part has no other.
            const burnt =
              hazard !== undefined && hazard[cell] !== 0 ? 2 * tileCells * tileCells : 0;
            const d2 = dc * dc + dr * dr + burnt;
            if (d2 < bestD2 || (d2 === bestD2 && cell < best)) {
              bestD2 = d2;
              best = cell;
            }
          }
          cellOf.push(best);
          tileOf.push(tileRow * tileCols + tileCol);
        }
      }
    }
  }

  const size = cellOf.length;
  const x = new Float64Array(size);
  const z = new Float64Array(size);
  cellOf.forEach((cell, node) => {
    const col = cell % cols;
    x[node] = (col + 0.5) * cellSize;
    z[node] = ((cell - col) / cols + 0.5) * cellSize;
  });

  // Straight edges: walkable neighbours on both sides of a tile border.
  const straight: number[][] = Array.from({ length: size }, () => []);
  const link = (lists: number[][], a: number, b: number): void => {
    const from = lists[a] as number[];
    if (from.includes(b)) return;
    from.push(b);
    (lists[b] as number[]).push(a);
  };
  const touch = (cellA: number, cellB: number): void => {
    const a = nodeOfCell[cellA] as number;
    const b = nodeOfCell[cellB] as number;
    if (a !== -1 && b !== -1) link(straight, a, b);
  };
  for (let row = 0; row < rows; row++) {
    for (let col = tileCells; col < cols; col += tileCells) {
      touch(row * cols + col - 1, row * cols + col);
    }
  }
  for (let row = tileCells; row < rows; row += tileCells) {
    for (let col = 0; col < cols; col++) touch((row - 1) * cols + col, row * cols + col);
  }

  // Diagonal edges: reachable over the tile beside AND over the tile below (or above).
  const all = straight.map((list) => [...list]);
  for (let a = 0; a < size && tileCols > 1; a++) {
    const tile = tileOf[a] as number;
    const below = (straight[a] as number[]).filter((n) => tileOf[n] === tile + tileCols);
    if (below.length === 0) continue;
    for (const side of [1, -1]) {
      const besides = (straight[a] as number[]).filter((n) => tileOf[n] === tile + side);
      for (const beside of besides) {
        for (const d of straight[beside] as number[]) {
          if (tileOf[d] !== tile + side + tileCols) continue;
          if (below.some((c) => (straight[c] as number[]).includes(d))) link(all, a, d);
        }
      }
    }
  }

  const edgeStart = new Int32Array(size + 1);
  let edges = 0;
  all.forEach((list, node) => {
    list.sort((a, b) => a - b);
    edges += list.length;
    edgeStart[node + 1] = edges;
  });
  const edgeTo = new Int32Array(edges);
  const edgeCost = new Float64Array(edges);
  all.forEach((list, node) => {
    let at = edgeStart[node] as number;
    for (const other of list) {
      const dx = (x[other] as number) - (x[node] as number);
      const dz = (z[other] as number) - (z[node] as number);
      edgeTo[at] = other;
      edgeCost[at] = Math.sqrt(dx * dx + dz * dz);
      at += 1;
    }
  });
  return { grid, tileCells, size, nodeOfCell, x, z, edgeStart, edgeTo, edgeCost };
}
