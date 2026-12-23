/** `routeGraph` (M4.15, ADR 0048): coarse nodes, edges, reachability and determinism. */
import { describe, expect, it } from 'vitest';
import { createTestContent, createTestMap, createTestZone } from '../../testing';
import { navGridFor, navRegions, routeGraph, type NavGrid, type RouteGraph } from './index';

let gridId = 0;
function gridOf(rows: readonly string[]): NavGrid {
  gridId += 1;
  const map = createTestMap(`map.test_graph_${gridId}`, rows);
  const zone = createTestZone({ id: 'zone.test_graph', spawn: { x: 0.25, z: 0.25 }, map });
  return navGridFor(
    createTestContent({ zones: { [zone.id]: zone }, maps: { [map.id]: map } }),
    zone.id,
  );
}

const nodeAt = (graph: RouteGraph, col: number, row: number) =>
  graph.nodeOfCell[row * graph.grid.cols + col] as number;
const edgesOf = (graph: RouteGraph, node: number) =>
  [...graph.edgeTo.slice(graph.edgeStart[node], graph.edgeStart[node + 1])] as number[];

/** Connected components of the graph, as a label per node. */
function components(graph: RouteGraph): Int32Array {
  const label = new Int32Array(graph.size).fill(-1);
  let next = 0;
  for (let seed = 0; seed < graph.size; seed++) {
    if (label[seed] !== -1) continue;
    const queue = [seed];
    label[seed] = next;
    for (let node = queue.pop(); node !== undefined; node = queue.pop()) {
      for (const other of edgesOf(graph, node)) {
        if (label[other] !== -1) continue;
        label[other] = next;
        queue.push(other);
      }
    }
    next += 1;
  }
  return label;
}

/** Deterministic noise map: about `share` of the cells blocked. */
function noise(cols: number, rows: number, share: number, seed: number): string[] {
  let state = seed;
  const random = () => (state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  return Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => (random() < share ? '#' : '.')).join(''),
  );
}

describe('routeGraph', () => {
  it('makes one node per connected walkable part of a tile', () => {
    // Two 4 x 4 tiles; a wall splits the left one into two parts.
    const graph = routeGraph(gridOf(['.#......', '.#......', '.#......', '.#......']), 4);
    expect(graph.size).toBe(3);
    expect(nodeAt(graph, 0, 0)).toBe(0);
    expect(nodeAt(graph, 1, 0)).toBe(-1);
    expect(nodeAt(graph, 2, 3)).toBe(1);
    expect(nodeAt(graph, 7, 0)).toBe(2);
    expect(edgesOf(graph, 0)).toEqual([]);
    expect(edgesOf(graph, 1)).toEqual([2]);
    expect(edgesOf(graph, 2)).toEqual([1]);
  });

  it('puts the representative on a walkable cell of the part, nearest to its centroid', () => {
    const graph = routeGraph(gridOf(['....', '.##.', '.##.', '....']), 4);
    expect(graph.size).toBe(1);
    // The centroid (1.5, 1.5) lies in the block; the lowest index among the nearest cells wins.
    expect([graph.x[0], graph.z[0]]).toEqual([0.75, 0.25]);
  });

  it('joins tiles only where both sides of the border are walkable', () => {
    const graph = routeGraph(gridOf(['...#....', '...#....', '...#....', '...#....']), 4);
    expect(edgesOf(graph, 0)).toEqual([]);
    const gap = routeGraph(gridOf(['...#....', '........', '...#....', '...#....']), 4);
    expect(edgesOf(gap, 0)).toEqual([1]);
    expect(gap.edgeCost[0]).toBeCloseTo((gap.x[1] as number) - (gap.x[0] as number), 12);
  });

  it('adds a diagonal edge only when both ways round the corner exist', () => {
    const open = Array.from({ length: 8 }, () => '........');
    const graph = routeGraph(gridOf(open), 4);
    expect(edgesOf(graph, 0)).toEqual([1, 2, 3]);
    expect(edgesOf(graph, 3)).toEqual([0, 1, 2]);
    // The top right tile is solid: 0 and 3 meet only over tile 2 (bottom left).
    const corner = routeGraph(gridOf(open.map((r, i) => (i < 4 ? '....####' : r))), 4);
    expect(edgesOf(corner, 0)).toEqual([1]);
    expect(edgesOf(corner, 1)).toEqual([0, 2]);
  });

  it('handles partial tiles at the zone edge and a single column of tiles', () => {
    const graph = routeGraph(gridOf(Array.from({ length: 10 }, () => '...')), 4);
    expect(graph.size).toBe(3);
    expect(edgesOf(graph, 0)).toEqual([1]);
    expect(edgesOf(graph, 1)).toEqual([0, 2]);
  });

  it('is exact about reachability: same components as navRegions on noisy maps', () => {
    for (const [share, seed] of [
      [0.35, 1],
      [0.45, 2],
      [0.55, 3],
    ] as const) {
      const grid = gridOf(noise(97, 83, share, seed));
      const graph = routeGraph(grid, 8);
      const regions = navRegions(grid);
      const label = components(graph);
      const regionOfLabel = new Map<number, number>();
      const labels = new Set<number>();
      for (let cell = 0; cell < grid.cols * grid.rows; cell++) {
        const node = graph.nodeOfCell[cell] as number;
        const region = regions[cell] as number;
        expect(node === -1).toBe(region === 0);
        if (node === -1) continue;
        const own = label[node] as number;
        labels.add(own);
        expect(regionOfLabel.get(own) ?? region).toBe(region);
        regionOfLabel.set(own, region);
      }
      expect(new Set(regionOfLabel.values()).size).toBe(labels.size);
    }
  });

  it('is cached per grid and tile size and deterministic', () => {
    const rows = noise(64, 64, 0.3, 9);
    const grid = gridOf(rows);
    expect(routeGraph(grid, 8)).toBe(routeGraph(grid, 8));
    expect(routeGraph(grid, 4)).not.toBe(routeGraph(grid, 8));
    const again = routeGraph(gridOf(rows), 8);
    const first = routeGraph(grid, 8);
    expect(again.nodeOfCell).toEqual(first.nodeOfCell);
    expect(again.edgeTo).toEqual(first.edgeTo);
    expect(again.edgeCost).toEqual(first.edgeCost);
    expect(() => routeGraph(grid, 0)).toThrow(/positive integer/);
  });

  it('covers a 1024 x 1536 m zone', () => {
    const zone = createTestZone({
      id: 'zone.test_big',
      spawn: { x: 5, z: 5 },
      size: { width: 1024, depth: 1536 },
    });
    const grid = navGridFor(createTestContent({ zones: { [zone.id]: zone } }), zone.id);
    const graph = routeGraph(grid, 16);
    expect(graph.size).toBe(128 * 192);
    expect(edgesOf(graph, 129)).toHaveLength(8);
  });
});
