/**
 * P1 (ADR 0095): the coarse graph of a long walk (ADR 0048) for whoever minds ground with a price of its own (`registerGroundPrice`). The parts and which
 * of them touch are those of the zone, so a walk may begin in one graph and go on in the other when the price changes under way. Two things differ: a leg
 * ends on the cheapest cells of a part, or every leg would run into the water and out again, and the way between two parts costs what their ground
 * costs, or the exact legs would follow a coarse line straight through the shoals.
 */
import type { RouteGraph } from '../spatial';
import type { GroundPrice } from './ground-price';

type Priced = Pick<GroundPrice, 'cells' | 'bounds'>;

/** What lies in the parts, whatever it costs now: every code of a part with its number of cells and the one nearest to its middle. */
interface Parts {
  /** Nodes with a code, and where their entries begin; one more at the end. */
  readonly nodes: readonly number[];
  readonly starts: readonly number[];
  readonly codes: readonly number[];
  readonly counts: readonly number[];
  readonly cells: readonly number[];
  /** Squared distance of the cell from the middle of the part (cells). */
  readonly fars: readonly number[];
  /** Graphs by price, the oldest first. */
  readonly graphs: Map<string, RouteGraph>;
}

const partsByGraph = new WeakMap<RouteGraph, WeakMap<Uint8Array, Parts>>();
/** While the water stands there are as many prices as sorts of walkers; while it moves the price of every tick is another one. */
const KEPT_GRAPHS = 6;

/** @internal `graph` as somebody sees it for whom one metre of the ground with a code of `price` costs `extra[code]` more metres. */
export function pricedGraph(
  graph: RouteGraph,
  price: Priced,
  extra: readonly number[],
): RouteGraph {
  let byCells = partsByGraph.get(graph);
  if (!byCells) partsByGraph.set(graph, (byCells = new WeakMap()));
  let parts = byCells.get(price.cells);
  if (!parts) byCells.set(price.cells, (parts = readParts(graph, price)));
  const { graphs } = parts;
  const key = extra.join();
  let priced = graphs.get(key);
  if (!priced) {
    if (graphs.size >= KEPT_GRAPHS) graphs.delete(graphs.keys().next().value as string);
    graphs.set(key, (priced = withPrice(graph, parts, extra)));
  }
  return priced;
}

const CODES = 256;

function readParts(graph: RouteGraph, { bounds, cells: codeOf }: Priced): Parts {
  const { grid, nodeOfCell, tileCells } = graph;
  const { cellSize, cols, rows } = grid;
  const parts = {
    ...{ nodes: [] as number[], starts: [] as number[], codes: [] as number[] },
    ...{ counts: [] as number[], cells: [] as number[], fars: [] as number[] },
  };
  // The nodes of a tile follow each other, there are never more than cells.
  const count = new Uint32Array(tileCells * tileCells * CODES);
  const best = new Int32Array(count.length);
  const far = new Float64Array(count.length);
  for (let r0 = bounds.r0 - (bounds.r0 % tileCells); r0 <= bounds.r1; r0 += tileCells) {
    for (let c0 = bounds.c0 - (bounds.c0 % tileCells); c0 <= bounds.c1; c0 += tileCells) {
      let first = Number.POSITIVE_INFINITY;
      const seen: number[] = [];
      let isPriced = false;
      for (let row = r0; row < Math.min(rows, r0 + tileCells); row++) {
        for (let col = c0; col < Math.min(cols, c0 + tileCells); col++) {
          const cell = row * cols + col;
          const node = nodeOfCell[cell] as number;
          if (node < 0) continue;
          // Cells are met in the order the nodes were numbered in, so the first one is the lowest.
          first = Math.min(first, node);
          const code = codeOf[cell] as number;
          isPriced ||= code !== 0;
          const slot = (node - first) * CODES + code;
          const d2 =
            (col + 0.5 - (graph.x[node] as number) / cellSize) ** 2 +
            (row + 0.5 - (graph.z[node] as number) / cellSize) ** 2;
          if (count[slot] === 0) seen.push(slot);
          if (count[slot] === 0 || d2 < (far[slot] as number)) {
            best[slot] = cell;
            far[slot] = d2;
          }
          count[slot] = (count[slot] as number) + 1;
        }
      }
      let last = -1;
      for (const slot of seen.sort((a, b) => a - b)) {
        const node = first + Math.floor(slot / CODES);
        if (isPriced) {
          if (node !== last) {
            parts.nodes.push(node);
            parts.starts.push(parts.codes.length);
            last = node;
          }
          parts.codes.push(slot % CODES);
          parts.counts.push(count[slot] as number);
          parts.cells.push(best[slot] as number);
          parts.fars.push(far[slot] as number);
        }
        count[slot] = 0;
      }
    }
  }
  parts.starts.push(parts.codes.length);
  return { ...parts, graphs: new Map() };
}

function withPrice(graph: RouteGraph, parts: Parts, extra: readonly number[]): RouteGraph {
  const { edgeStart, edgeTo } = graph;
  const { cellSize, cols } = graph.grid;
  const x = Float64Array.from(graph.x);
  const z = Float64Array.from(graph.z);
  const edgeCost = Float64Array.from(graph.edgeCost);
  /** By node: how much dearer a metre is there, on average. */
  const dearer = new Float64Array(graph.size);
  const num = (values: ArrayLike<number>, i: number): number => values[i] as number;
  const priceOf = (code: number): number => (code === 0 ? 0 : (extra[code] ?? 0));
  parts.nodes.forEach((node, i) => {
    let sum = 0;
    let all = 0;
    let cheapest = -1;
    for (let k = num(parts.starts, i); k < num(parts.starts, i + 1); k++) {
      const price = priceOf(num(parts.codes, k));
      sum += price * num(parts.counts, k);
      all += num(parts.counts, k);
      const than = cheapest < 0 ? Infinity : priceOf(num(parts.codes, cheapest));
      if (price > than) continue;
      if (price === than && num(parts.fars, k) >= num(parts.fars, cheapest)) continue;
      cheapest = k;
    }
    dearer[node] = sum / all;
    // Nothing to mind there now: the part is the one of the zone.
    if (sum === 0) return;
    const cell = num(parts.cells, cheapest);
    x[node] = ((cell % cols) + 0.5) * cellSize;
    z[node] = (Math.floor(cell / cols) + 0.5) * cellSize;
  });
  const lengthOf = (a: number, b: number): number => {
    const [dx, dz] = [num(x, a) - num(x, b), num(z, a) - num(z, b)];
    return Math.sqrt(dx * dx + dz * dz) * (1 + (num(dearer, a) + num(dearer, b)) / 2);
  };
  for (const node of parts.nodes) {
    for (let edge = num(edgeStart, node); edge < num(edgeStart, node + 1); edge++) {
      const other = num(edgeTo, edge);
      edgeCost[edge] = lengthOf(node, other);
      // Its neighbour may lie outside of the ground with a price: the way back costs the same.
      for (let back = num(edgeStart, other); back < num(edgeStart, other + 1); back++) {
        if (edgeTo[back] === node) edgeCost[back] = num(edgeCost, edge);
      }
    }
  }
  return { ...graph, x, z, edgeCost };
}
