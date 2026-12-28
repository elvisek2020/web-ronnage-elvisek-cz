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
  readonly nodes: Int32Array;
  readonly starts: Int32Array;
  readonly codes: Int32Array;
  readonly counts: Int32Array;
  readonly cells: Int32Array;
  /** Squared distance of the cell from the middle of the part (cells). */
  readonly fars: Float64Array;
  /** The edges with an end in one of the nodes, both directions, and their ends. */
  readonly edges: Int32Array;
  readonly edgeFrom: Int32Array;
  readonly edgeTo: Int32Array;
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
  const { edgeStart, edgeTo, grid, nodeOfCell, tileCells } = graph;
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

  // Every edge has its way back as one of the other node: a neighbour outside of the ground with a price has some to change too.
  const isPart = new Uint8Array(graph.size);
  for (const node of parts.nodes) isPart[node] = 1;
  const ends = { edges: [] as number[], from: [] as number[], to: [] as number[] };
  for (let from = 0; from < graph.size; from++) {
    for (let edge = edgeStart[from] as number; edge < (edgeStart[from + 1] as number); edge++) {
      const to = edgeTo[edge] as number;
      if (isPart[from] === 0 && isPart[to] === 0) continue;
      ends.edges.push(edge);
      ends.from.push(from);
      ends.to.push(to);
    }
  }
  return {
    nodes: Int32Array.from(parts.nodes),
    starts: Int32Array.from(parts.starts),
    codes: Int32Array.from(parts.codes),
    counts: Int32Array.from(parts.counts),
    cells: Int32Array.from(parts.cells),
    fars: Float64Array.from(parts.fars),
    edges: Int32Array.from(ends.edges),
    edgeFrom: Int32Array.from(ends.from),
    edgeTo: Int32Array.from(ends.to),
    graphs: new Map(),
  };
}

/** While the water moves this runs up to several times a second, inside the tick of whoever clicks: plain loops over numbers. */
function withPrice(graph: RouteGraph, parts: Parts, extra: readonly number[]): RouteGraph {
  const { cellSize, cols } = graph.grid;
  const { nodes, starts, codes, counts, cells, fars, edges, edgeFrom, edgeTo } = parts;
  const x = graph.x.slice();
  const z = graph.z.slice();
  const edgeCost = graph.edgeCost.slice();
  const priceOf = Float64Array.from({ length: CODES }, (_, code) =>
    code === 0 ? 0 : (extra[code] ?? 0),
  );
  /** By node: how much dearer a metre is there, on average. */
  const dearer = new Float64Array(graph.size);
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i] as number;
    let sum = 0;
    let all = 0;
    let cheapest = -1;
    let lowest = Number.POSITIVE_INFINITY;
    let nearest = Number.POSITIVE_INFINITY;
    for (let k = starts[i] as number; k < (starts[i + 1] as number); k++) {
      const price = priceOf[codes[k] as number] as number;
      const far = fars[k] as number;
      sum += price * (counts[k] as number);
      all += counts[k] as number;
      if (price > lowest || (price === lowest && far >= nearest)) continue;
      cheapest = cells[k] as number;
      lowest = price;
      nearest = far;
    }
    dearer[node] = sum / all;
    // Nothing to mind there now: the part is the one of the zone.
    if (sum === 0) continue;
    x[node] = ((cheapest % cols) + 0.5) * cellSize;
    z[node] = (Math.floor(cheapest / cols) + 0.5) * cellSize;
  }
  for (let i = 0; i < edges.length; i++) {
    const a = edgeFrom[i] as number;
    const b = edgeTo[i] as number;
    const dx = (x[a] as number) - (x[b] as number);
    const dz = (z[a] as number) - (z[b] as number);
    // The way back comes to the same number: nothing here depends on which end is which.
    edgeCost[edges[i] as number] =
      Math.sqrt(dx * dx + dz * dz) * (1 + ((dearer[a] as number) + (dearer[b] as number)) / 2);
  }
  return { ...graph, x, z, edgeCost };
}
