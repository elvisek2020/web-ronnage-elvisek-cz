/** P1: a long walk minds ground with a price as a whole, not only inside its legs. */
import { describe, expect, it } from 'vitest';
import { createRng } from '../../core';
import { createTestContent, createTestMap, createTestZone } from '../../testing';
import { navGridFor, routeGraph } from '../spatial';
import { pricedGraph } from './priced-route';
import { findRoute } from './route';

const ZONE = 'zone.field';
/** 160 × 80 m, tiles of 8 m. Water at z 0–56 over x 48–112, a ridge 1 m wide in it at z 20. */
const [WEST, EAST, SOUTH, RIDGE] = [48, 112, 56, 20];

function field() {
  const map = createTestMap(
    'map.field',
    Array.from({ length: 160 }, () => '.'.repeat(320)),
  );
  const content = createTestContent({
    maps: { [map.id]: map },
    zones: { [ZONE]: createTestZone({ id: ZONE, spawn: { x: 5, z: 20 }, map }) },
  });
  const grid = navGridFor(content, ZONE);
  const cells = new Uint8Array(grid.cols * grid.rows);
  for (let row = 0; row < SOUTH * 2; row++) {
    if (row === RIDGE * 2 || row === RIDGE * 2 + 1) continue;
    // Two codes: a deep strip in the middle and shallows to both sides of it.
    for (let col = WEST * 2; col < EAST * 2; col++) {
      cells[row * grid.cols + col] = col >= 150 && col < 170 ? 2 : 1;
    }
  }
  const price = { cells, bounds: { c0: WEST * 2, r0: 0, c1: EAST * 2 - 1, r1: SOUTH * 2 - 1 } };
  const graph = routeGraph(grid, 16);
  const nodeAt = (x: number, z: number) => graph.nodeOfCell[z * 2 * grid.cols + x * 2] as number;
  return { graph, nodeAt, price };
}

describe('the coarse graph with a price', () => {
  it('has the same parts, and the way goes round what is dear', () => {
    const { graph, nodeAt, price } = field();
    const south = (extra: readonly number[]) => {
      const priced = pricedGraph(graph, price, extra);
      expect([priced.size, priced.nodeOfCell, priced.edgeTo]).toEqual([
        ...[graph.size, graph.nodeOfCell, graph.edgeTo],
      ]);
      const found = findRoute(priced, nodeAt(4, 36), nodeAt(156, 36), 10_000);
      return found.ok ? Math.max(...found.nodes.map((node) => priced.z[node] as number)) : NaN;
    };
    expect(south([0, 0, 0])).toBeLessThan(45);
    expect(south([0, 0.8, 0.8])).toBeGreaterThan(SOUTH);
    // The strip alone is not worth the detour.
    expect(south([0, 0, 0.8])).toBeLessThan(45);
  });

  it('legs end on the cheapest cells of a part, as near to its middle as they lie', () => {
    const { graph, nodeAt, price } = field();
    const priced = pricedGraph(graph, price, [0, 1, 2]);
    const on = (x: number, z: number) => {
      const node = nodeAt(x, z);
      return [priced.x[node], priced.z[node]];
    };
    expect(on(60, 20)[1]).toBeCloseTo(RIDGE + 0.5, 0);
    // Without a dry cell the shallow one, without water the middle of the part.
    expect(on(76, 36)[0]).toBeLessThan(75);
    expect(on(20, 36)).toEqual([graph.x[nodeAt(20, 36)], graph.z[nodeAt(20, 36)]]);
  });

  it('there and back cost the same, nobody gets anything for less than its length', () => {
    const { graph, price } = field();
    const { edgeCost, edgeStart, edgeTo, size, x, z } = pricedGraph(graph, price, [0, 1, 2]);
    const cost = new Map<string, number>();
    for (let node = 0; node < size; node++) {
      for (let e = edgeStart[node] as number; e < (edgeStart[node + 1] as number); e++) {
        cost.set(`${node}>${edgeTo[e]}`, edgeCost[e] as number);
      }
    }
    for (const [way, metres] of cost) {
      const [a, b] = way.split('>').map(Number) as [number, number];
      expect(cost.get(`${b}>${a}`)).toBe(metres);
      const length = Math.hypot(
        (x[a] as number) - (x[b] as number),
        (z[a] as number) - (z[b] as number),
      );
      expect(metres).toBeGreaterThanOrEqual(length - 1e-9);
    }
  });

  it('given random ground and prices, comes to the last bit to what the rule says part by part', () => {
    const rng = createRng(11);
    const { graph: open } = field();
    const { cols, rows, cellSize } = open.grid;
    const blocked = Uint8Array.from({ length: cols * rows }, () => (rng.next() < 0.3 ? 1 : 0));
    const graph = routeGraph({ ...open.grid, blocked }, 16);
    const cells = new Uint8Array(cols * rows);
    const bounds = { c0: 37, r0: 5, c1: 250, r1: 131 };
    for (let row = bounds.r0; row <= bounds.r1; row++) {
      for (let col = bounds.c0; col <= bounds.c1; col++) {
        if (rng.next() < 0.6) cells[row * cols + col] = rng.int(1, 5);
      }
    }
    const cellsOf = new Map<number, number[]>();
    graph.nodeOfCell.forEach((node, cell) => {
      if (node >= 0) cellsOf.set(node, [...(cellsOf.get(node) ?? []), cell]);
    });
    for (let i = 0; i < 12; i++) {
      // Some codes cost nothing at times, as those that are dry; the others a fraction that does not add up evenly.
      const extra = [
        7,
        ...Array.from({ length: 5 }, () => (rng.next() < 0.4 ? 0 : rng.next() * 3)),
      ];
      const x = Array.from(graph.x);
      const z = Array.from(graph.z);
      const dearer = x.map(() => 0);
      for (const [node, own] of cellsOf) {
        const priceOf = (code: number) => (code === 0 ? 0 : (extra[code] as number));
        const farOf = (cell: number) =>
          ((cell % cols) + 0.5 - (graph.x[node] as number) / cellSize) ** 2 +
          (Math.floor(cell / cols) + 0.5 - (graph.z[node] as number) / cellSize) ** 2;
        let sum = 0;
        let best: [price: number, far: number, cell: number] = [Infinity, Infinity, -1];
        for (let code = 0; code <= 5; code++) {
          const same = own.filter((cell) => cells[cell] === code);
          sum += priceOf(code) * same.length;
          for (const cell of same) {
            const [price, far] = [priceOf(code), farOf(cell)];
            if (price < best[0] || (price === best[0] && far < best[1])) best = [price, far, cell];
          }
        }
        if (sum === 0) continue;
        dearer[node] = sum / own.length;
        x[node] = ((best[2] % cols) + 0.5) * cellSize;
        z[node] = (Math.floor(best[2] / cols) + 0.5) * cellSize;
      }
      const priced = pricedGraph(graph, { cells, bounds }, extra);
      expect([Array.from(priced.x), Array.from(priced.z)]).toEqual([x, z]);
      const at = (values: ArrayLike<number>, k: number) => values[k] as number;
      for (let node = 0; node < graph.size; node++) {
        for (let e = at(graph.edgeStart, node); e < at(graph.edgeStart, node + 1); e++) {
          const other = at(graph.edgeTo, e);
          const [dx, dz] = [at(x, node) - at(x, other), at(z, node) - at(z, other)];
          const cost =
            Math.sqrt(dx * dx + dz * dz) * (1 + (at(dearer, node) + at(dearer, other)) / 2);
          expect(priced.edgeCost[e]).toBe(cost);
        }
      }
    }
  });

  it('is kept while the price stands, and forgotten once it moves on', () => {
    const { graph, price } = field();
    const first = pricedGraph(graph, price, [0, 0.5, 0]);
    expect(pricedGraph(graph, price, [0, 0.5, 0])).toBe(first);
    for (let i = 1; i <= 6; i++) pricedGraph(graph, price, [0, i, 0]);
    expect(pricedGraph(graph, price, [0, 0.5, 0])).not.toBe(first);
  });
});
