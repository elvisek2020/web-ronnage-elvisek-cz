/**
 * M6.3 §11 "Generator", the coast as a whole (docs/milestones/M6.3.md §4.2–4.3): everything of the
 * plan is reachable, the roads are walkable and gentle, the edges are closed, the sea is open and
 * the scatter keeps out of the town.
 */
import { cropAt } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { pointAt, polylineLength } from './canvas';
import {
  coastZ,
  COLS,
  DEFAULT_SEED,
  floodFrom,
  generateGreenhollow,
  insideWalls,
  PIER_DECK_M,
  PIER_END_Z,
  PIERS_X,
  RIVER_BRIDGE,
  scatterFootprint,
  SEA_LEVEL_M,
  SOUTH_MOB_AREAS,
  SOUTH_NPC_POINTS,
  SOUTH_QUEST_POINTS,
  SOUTH_RESPAWN_POINTS,
  SOUTH_ROADS,
  SOUTH_SPAWN_CIRCLES,
  SOUTH_WAYSTONES,
  SOUTH_Z0,
  STRIBRNICE_FORD,
  TOWN_PLATEAU_M,
  ZONE_DEPTH_M,
  ZONE_ROWS,
  type GeneratedMap,
  type Point,
} from './index';
import { polygonInset } from './south-land';
import { FIELDS } from './south-layout';
import { southShape } from './south-shape';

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

  it('has the shops around the square and in the two streets to it within 45 m of the stone on foot', () => {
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
});

describe('shape of the coast', () => {
  it('is closed at its western and eastern edge and opens to the sea over its whole width', () => {
    const { blocked, ground } = generated.canvas;
    const sea = ground[(ZONE_ROWS - 1) * COLS + 1040];
    for (let row = SOUTH_Z0 * 2; row < ZONE_ROWS; row++) {
      for (const col of [0, 6, COLS - 7, COLS - 1]) {
        expect(blocked[row * COLS + col], `(${(col + 0.5) / 2}, ${row / 2})`).toBe(1);
      }
    }
    for (let col = 0; col < COLS; col++) {
      expect(ground[(ZONE_ROWS - 1) * COLS + col]).toBe(sea);
    }
    expect(coastZ(520)).toBe(1406);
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

  it('has water up to the stone bridge', () => {
    const { field } = generated.south;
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

describe('Stříbrnice', () => {
  it('is crossed on foot by the ford, so no open bank is longer than 140 m without a crossing (M6.4)', () => {
    const shape = southShape(DEFAULT_SEED);
    const { canvas } = generated;
    const [a, b] = STRIBRNICE_FORD.points as readonly [Point, Point];
    for (let s = 0; s <= 1; s += 0.02) {
      const at = { x: a.x + (b.x - a.x) * s, z: a.z + (b.z - a.z) * s };
      expect(open(at.x, at.z), `ford (${at.x.toFixed(1)}, ${at.z.toFixed(1)})`).toBe(true);
    }
    let from = 1080;
    let longest = 0;
    for (let z = 1080; z <= 1400; z += 0.5) {
      // The middle of the stream at this z: open there = a crossing.
      let middle = 640;
      let best = Infinity;
      for (let x = 625; x < 665; x += 0.5) {
        const { distance } = shape.river(x, z);
        if (distance < best) [best, middle] = [distance, x];
      }
      if (canvas.blocked[canvas.indexAt(middle, z)]) continue;
      longest = Math.max(longest, z - from);
      from = z;
    }
    expect(longest).toBeGreaterThan(50);
    expect(longest).toBeLessThanOrEqual(140);
  });
});
