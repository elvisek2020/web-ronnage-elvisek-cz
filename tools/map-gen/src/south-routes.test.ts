/**
 * M6.3 §11 "Generator", the coast as a whole (docs/milestones/M6.3.md §4.2–4.3): everything of the
 * plan is reachable, the roads are walkable and gentle, closed slices are closed, the sea is open and
 * the scatter keeps out of the town.
 */
import { cropAt, SCATTER_SEED, scatterCell, SCATTER_CELL_M } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { pointAt, polylineLength } from './canvas';
import {
  coastZ,
  COLS,
  corridorDistance,
  floodFrom,
  generateGreenhollow,
  insideWalls,
  PASS_CORRIDOR_M,
  PIER_DECK_M,
  PIER_END_Z,
  PIERS_X,
  RIVER_BRIDGE,
  scatterFootprint,
  scatterLookup,
  SEA_LEVEL_M,
  SLICE_C_MAX_X,
  SLICE_C_MIN_X,
  SOUTH_MOB_AREAS,
  SOUTH_NPC_POINTS,
  SOUTH_QUEST_POINTS,
  SOUTH_RESPAWN_POINTS,
  SOUTH_ROADS,
  SOUTH_SPAWN_CIRCLES,
  SOUTH_WAYSTONES,
  SOUTH_Z0,
  TOWN_PLATEAU_M,
  ZONE_DEPTH_M,
  ZONE_ROWS,
  type GeneratedMap,
  type Point,
} from './index';
import { polygonInset } from './south-land';
import { FIELDS } from './south-layout';

const LIPOVEC: Point = { x: 60, z: 140 };
/** People of the shops (§5.2): at most this far from the stone on foot. */
const SHOPS = [
  'smith_krystof',
  'armourer_marketa',
  'alchemist_stela',
  'innkeeper_matous',
  'trader_nela',
] as const;
const MAX_SHOP_WALK_M = 45;

let generated: GeneratedMap;
let reached: Uint8Array;
const open = (x: number, z: number) => reached[generated.canvas.indexAt(x, z)] === 1;

beforeAll(() => {
  generated = generateGreenhollow();
  reached = floodFrom(generated.canvas, generated.canvas.indexAt(LIPOVEC.x, LIPOVEC.z));
}, 120_000);

/** Walking distances (m, 8 neighbours, no corner cutting) from a point, up to `limit`. */
function walkFrom({ x, z }: Point, limit: number): Map<number, number> {
  const { blocked } = generated.canvas;
  const done = new Map<number, number>();
  const buckets: number[][] = [[generated.canvas.indexAt(x, z)]];
  // Quarter-metre buckets: a Dial queue is exact enough for a limit in metres.
  for (let b = 0; b < limit * 4; b++) {
    for (const index of buckets[b] ?? []) {
      if (done.has(index)) continue;
      done.set(index, b / 4);
      for (const [dc, dr] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ] as const) {
        const next = index + dc + dr * COLS;
        if (blocked[next] || blocked[index + dc] || blocked[index + dr * COLS]) continue;
        const cost = b + (dc && dr ? 3 : 2);
        (buckets[cost] ??= []).push(next);
      }
    }
  }
  return done;
}

describe('the coast is reachable', () => {
  it('connects Lipovec with every point of the plan and the pier ends', () => {
    const points: [string, Point][] = [
      ...Object.entries(SOUTH_NPC_POINTS),
      ...Object.entries(SOUTH_QUEST_POINTS).flatMap(([id, list]) =>
        list.map((point): [string, Point] => [id, point]),
      ),
      ...SOUTH_RESPAWN_POINTS.map(({ id, point }): [string, Point] => [id, point]),
      ...PIERS_X.map((x): [string, Point] => [`pier ${x}`, { x, z: PIER_END_Z - 1 }]),
      ['lighthouse path', { x: 706, z: 1416 }],
    ];
    for (const [id, { x, z }] of points) expect(open(x, z), `${id} (${x}, ${z})`).toBe(true);
  });

  it('has every shop of the square within 45 m of the stone on foot', () => {
    const stone = SOUTH_WAYSTONES[0]!;
    const walk = walkFrom({ x: stone.x + 1.5, z: stone.z }, MAX_SHOP_WALK_M);
    for (const id of SHOPS) {
      const { x, z } = SOUTH_NPC_POINTS[id]!;
      expect(walk.has(generated.canvas.indexAt(x, z)), id).toBe(true);
    }
  });

  it('keeps mob areas and circles mostly walkable', () => {
    const share = (cells: number[]) => cells.reduce((sum, v) => sum + v, 0) / cells.length;
    for (const { name, area } of SOUTH_MOB_AREAS) {
      const cells: number[] = [];
      generated.canvas.forRect(area, (index) => cells.push(reached[index] as number));
      expect(share(cells), name).toBeGreaterThan(0.75);
    }
    for (const { mob, at, radius } of SOUTH_SPAWN_CIRCLES) {
      const cells: number[] = [];
      generated.canvas.forCircle(at.x, at.z, radius, (index) =>
        cells.push(reached[index] as number),
      );
      expect(share(cells), `${mob} (${at.x}, ${at.z})`).toBeGreaterThan(0.75);
    }
  });
});

describe('roads of the coast', () => {
  it('are open over their whole band and never steeper than 0.10 along the line', () => {
    const { field } = generated.south;
    for (const { id, points } of SOUTH_ROADS) {
      const length = polylineLength(points);
      for (let s = 0; s + 4 <= length; s += 1) {
        const a = pointAt(points, s);
        const b = pointAt(points, s + 4);
        const where = `${id} at (${a.x.toFixed(1)}, ${a.z.toFixed(1)})`;
        expect(open(a.x, a.z), where).toBe(true);
        if (a.z < SOUTH_Z0 - 60) continue; // the old road grade is checked in index.test
        const grade = Math.abs(field.at(b.x, b.z) - field.at(a.x, a.z)) / 4;
        expect(grade, where).toBeLessThanOrEqual(0.1);
        // Square to the road: at least the 4.5 m of the band, also in the pass.
        const nx = -(b.z - a.z) / 4;
        const nz = (b.x - a.x) / 4;
        let free = 0;
        for (let w = -2; w <= 2; w += 0.5) if (open(a.x + nx * w, a.z + nz * w)) free++;
        expect(free, where).toBe(9);
      }
    }
  });

  it('opens the pass without leaving trunks of removed trees behind', () => {
    const { north, canvas, world } = generated;
    const lookup = scatterLookup(canvas);
    let removed = 0;
    for (const tree of world.scatter) {
      if (corridorDistance(tree.x, tree.z) > PASS_CORRIDOR_M - 3) continue;
      const cell = scatterCell(
        SCATTER_SEED,
        Math.floor(tree.x / SCATTER_CELL_M),
        Math.floor(tree.z / SCATTER_CELL_M),
        lookup,
      );
      const footprint = scatterFootprint(north, tree);
      if (cell.some((other) => other.x === tree.x && other.z === tree.z)) {
        for (const index of footprint) expect(canvas.blocked[index]).toBe(1);
        continue;
      }
      removed++;
      const others = new Set(cell.flatMap((other) => scatterFootprint(canvas, other)));
      for (const index of footprint) {
        if (world.blockedBeforeScatter[index] || others.has(index)) continue;
        expect(canvas.blocked[index], `${tree.kind} (${tree.x}, ${tree.z})`).toBe(0);
      }
    }
    expect(removed).toBeGreaterThan(0);
  });
});

describe('shape of the coast', () => {
  it('keeps the closed slices closed', () => {
    const { blocked } = generated.canvas;
    for (let row = SOUTH_Z0 * 2; row < ZONE_ROWS; row++) {
      for (let col = 0; col < COLS; col++) {
        const x = (col + 0.5) * 0.5;
        if (x >= SLICE_C_MIN_X && x <= SLICE_C_MAX_X) continue;
        if (blocked[row * COLS + col] === 0) throw new Error(`open cell (${x}, ${row / 2})`);
      }
    }
  });

  it('opens to the sea along one long run of the southern edge', () => {
    const { ground } = generated.canvas;
    const sea = ground[(ZONE_ROWS - 1) * COLS + 1040];
    let run = 0;
    for (let col = 0; col < COLS; col++) {
      if (ground[(ZONE_ROWS - 1) * COLS + col] === sea) run++;
    }
    expect(run / 2).toBeGreaterThan(560);
    expect(coastZ(520)).toBe(1406);
    expect(coastZ(100)).toBe(Infinity);
  });

  it('has a level town, piers just above the sea and the lighthouse high over it', () => {
    const { field } = generated.south;
    for (const [x, z] of [
      [520, 1308],
      [450, 1390],
      [600, 1250],
      [520, 1403],
    ] as const) {
      expect(field.at(x, z)).toBeCloseTo(TOWN_PLATEAU_M, 2);
    }
    for (const x of PIERS_X) {
      expect(field.at(x, 1430)).toBeCloseTo(PIER_DECK_M, 2);
      expect(field.at(x + 3, 1430)).toBeGreaterThan(SEA_LEVEL_M);
    }
    expect(field.at(712, 1432)).toBeGreaterThan(SEA_LEVEL_M + 6);
    expect(field.at(638, 1308)).toBeCloseTo(0.35, 1);
    expect(RIVER_BRIDGE.x1 - RIVER_BRIDGE.x0).toBe(24);
  });

  it('has a rim with ledges and scree instead of a curtain, and water up to the bridge', () => {
    const { field } = generated.south;
    // From the crest (z 1024) to the open land: the face takes 28 m or more nearly everywhere.
    let wide = 0;
    let columns = 0;
    for (let x = 340; x <= 740; x += 8) {
      if (corridorDistance(x, 1040) < 40) continue;
      columns++;
      if (field.at(x, 1052) > field.at(x, 1112) + 4) wide++;
    }
    expect(wide / columns).toBeGreaterThan(0.75);
    // The bed lies under the water on both sides of the deck.
    const middle = (RIVER_BRIDGE.x0 + RIVER_BRIDGE.x1) / 2;
    for (const z of [1300, 1316]) {
      expect(field.at(middle, z)).toBeLessThan(field.at(middle, 1308) - 0.4);
    }
  });

  it('puts most hay stacks on stubble, never on standing crops', () => {
    const stacks = generated.south.props.filter(
      ({ model, x, z }) =>
        model === 'hay_stack' && FIELDS.some(({ points }) => polygonInset(points, x, z) > 0),
    );
    expect(stacks.length).toBeGreaterThan(20);
    const kinds = stacks.map(({ x, z }) => cropAt(x, z).kind);
    expect(kinds.every((kind) => kind === 'stubble' || kind === 'plough')).toBe(true);
    expect(kinds.filter((kind) => kind === 'stubble').length / kinds.length).toBeGreaterThan(0.5);
  });

  it('scatters no tree inside the walls and blocks every trunk of the coast', () => {
    const { south, canvas } = generated;
    expect(south.scatter.length).toBeGreaterThan(500);
    for (const tree of south.scatter) {
      expect(tree.z).toBeGreaterThanOrEqual(SOUTH_Z0);
      expect(tree.z).toBeLessThan(ZONE_DEPTH_M);
      expect(insideWalls(tree.x, tree.z), `${tree.kind} (${tree.x}, ${tree.z})`).toBe(false);
      for (const index of scatterFootprint(canvas, tree)) {
        if (index >= COLS * SOUTH_Z0 * 2) expect(canvas.blocked[index]).toBe(1);
      }
    }
  });
});
