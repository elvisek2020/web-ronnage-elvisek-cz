/**
 * The hills round Zelená úžlabina and between Jelení paseky and Šerý hvozd, and the bays of the outer mountains
 * (docs/maps.md, ADR 0094). Compared with release 20261226.1030: outside the listed rectangles every cell and every height
 * is the same, inside them nothing that was open closed. `mapgen` knows nothing of creatures, so those come from the content.
 */
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import { GROUND_TYPES, type ContentBundle, type Zone } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { beforeCastle } from './castle-testing';
import { quantise } from './heights';
import {
  COLS,
  floodFrom,
  generateGreenhollow,
  RIM_HILLS,
  WORLD_MOB_AREAS,
  WORLD_SIZE_M,
  type GeneratedMap,
  type Point,
} from './index';
import { beforeTide, blockedBeforeRimHills, inChangedLand, lampCells } from './solid-testing';

/** Release 20261226.1030 (its whole zone, the coast too) with `CHANGED_LAND` blanked. */
const BEFORE = {
  ground: '84e3bd69c2e1433f17a8d768e4da6597ba0d9e867166ce06986b642d679a9668',
  blocked: 'b252ff2f50fbd8b8ddde459ce71470016add26444670b295b0b719381c49186d',
  biome: '07a11f4573372222329baca8285d63c1c883bdc837d2901714404ebfb01d149a',
  heights: 'e67557807c08d71e7a6a7719de940947bece3e408ce9d7f83aafba2da6b1e9bd',
} as const;

let generated: GeneratedMap;
let before: Uint8Array;
let reached: Uint8Array;
let content: ContentBundle;
let zone: Zone;
const at = (index: number): Point => ({
  x: ((index % COLS) + 0.5) / 2,
  z: (Math.floor(index / COLS) + 0.5) / 2,
});
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

beforeAll(async () => {
  generated = generateGreenhollow();
  const { canvas } = generated;
  reached = floodFrom(canvas, canvas.indexAt(60, 140));
  before = blockedBeforeRimHills();
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  content = result.bundle;
  zone = content.zones['zone.greenhollow']!;
});

/** The old lamp on the top came later (R3, ./watch-top.test.ts): its four cells are open again. */
const withoutLamp = (cells: Uint8Array): Uint8Array => {
  const { canvas, watchTop } = generated;
  const blocked = cells.slice();
  for (const index of lampCells(canvas, watchTop)) blocked[index] = 0;
  return blocked;
};

describe('what changed', () => {
  it('lies in the listed rectangles: every other cell and height of the whole zone is the one of the release before', () => {
    // P1 let the sea fall dry in the south: ./solid-testing puts it back (./coast-frozen.test.ts holds what changed).
    // H1 built the castle later still (./castle.test.ts): its cells, trees and heights are taken back.
    const { samples, ...land } = beforeTide({ ...generated, ...beforeCastle(generated) });
    const cut = (cells: Uint8Array) => {
      const out = Uint8Array.from(cells);
      for (let index = 0; index < out.length; index++) {
        const { x, z } = at(index);
        if (inChangedLand(x, z)) out[index] = 255;
      }
      return sha256(out);
    };
    const { cols } = generated.south.field;
    const heights = new Uint8Array(samples.length * 2);
    // The volcano stands on the land of that release (./volcano.test.ts); here the land under it is asked.
    const { grid, walked } = generated.heights;
    samples.forEach((written, k) => {
      const value =
        k < grid.h.length && grid.h[k] !== walked.h[k] ? quantise(walked.h[k]!) : written;
      const inside = inChangedLand((k % cols) * 4, Math.floor(k / cols) * 4);
      heights[2 * k] = inside ? 255 : value & 0xff;
      heights[2 * k + 1] = inside ? 255 : value >>> 8;
    });
    expect({
      ground: cut(land.ground),
      blocked: cut(withoutLamp(land.blocked)),
      biome: cut(land.biome),
      heights: sha256(heights),
    }).toEqual(BEFORE);
  });

  it('closes no open ground but under a few new trunks, two metres from open ground', () => {
    const { world } = generated;
    const { canvas } = beforeCastle(generated);
    const blocked = withoutLamp(canvas.blocked);
    let opened = 0;
    const closed: string[] = [];
    let trunks = 0;
    for (let index = 0; index < COLS * WORLD_SIZE_M * 2; index++) {
      if (before[index] === blocked[index]) continue;
      if (!blocked[index]) {
        opened++;
        continue;
      }
      const { x, z } = at(index);
      const trunk = world.scatter.some((tree) => Math.hypot(tree.x - x, tree.z - z) < 1.7);
      // Whoever saved there stands beside it (`balance.movement.snap_radius_m`).
      const beside = [2, -2].some(
        (step) =>
          reached[canvas.indexAt(x + step, z)] === 1 || reached[canvas.indexAt(x, z + step)] === 1,
      );
      if (trunk && beside) trunks++;
      else closed.push(`${x},${z} ${GROUND_TYPES[canvas.ground[index] as number]}`);
    }
    expect(closed).toEqual([]);
    expect(trunks).toBeLessThan(40);
    expect(opened / 4).toBeGreaterThan(30_000); // m²
  });
});

/** Length (m) of the shortest way on foot (8 neighbours), Infinity when there is none within `limit`. */
function walk(from: Point, to: Point, limit = 400): number {
  const { canvas } = generated;
  const goal = canvas.indexAt(to.x, to.z);
  const far = new Float32Array(canvas.blocked.length).fill(Infinity);
  const start = canvas.indexAt(from.x, from.z);
  expect(reached[start] && reached[goal], `${JSON.stringify([from, to])}`).toBe(1);
  far[start] = 0;
  const rings: number[][] = [[start]];
  for (let k = 0; k < rings.length && k < limit * 4; k++) {
    for (const index of rings[k] ?? []) {
      const here = far[index] as number;
      if (Math.floor(here * 4) < k) continue;
      if (index === goal) return here;
      for (const [step, metres] of [
        [1, 0.5],
        [-1, 0.5],
        [COLS, 0.5],
        [-COLS, 0.5],
        [COLS + 1, Math.SQRT1_2],
        [COLS - 1, Math.SQRT1_2],
        [1 - COLS, Math.SQRT1_2],
        [-1 - COLS, Math.SQRT1_2],
      ] as const) {
        const next = index + step;
        if (canvas.blocked[next] !== 0) continue;
        const length = here + metres;
        if (length >= (far[next] as number) - 1e-4) continue;
        far[next] = length;
        (rings[Math.floor(length * 4)] ??= []).push(next);
      }
    }
  }
  return Infinity;
}

describe('the hills', () => {
  it('are no wall: no line of rock runs along the old ridges, one walks out of the valley beside the roads', () => {
    const { canvas } = generated;
    const closed = (x: number, z: number) => canvas.blocked[canvas.indexAt(x, z)] === 1;
    const line = (cells: boolean[]) => cells.filter(Boolean).length / cells.length;
    const along = (from: number, to: number) =>
      Array.from({ length: (to - from) * 2 }, (_, k) => from + k / 2 + 0.25);
    // Release 20261226.1030: 0.82, 0.79 and 0.87.
    for (let x = 258; x < 290; x += 2)
      expect(line(along(40, 288).map((z) => closed(x, z))), `x ${x}`).toBeLessThan(0.5);
    for (let z = 258; z < 290; z += 2)
      expect(line(along(30, 290).map((x) => closed(x, z))), `z ${z}`).toBeLessThan(0.45);
    for (let x = 550; x < 592; x += 2)
      expect(line(along(30, 300).map((z) => closed(x, z))), `x ${x}`).toBeLessThan(0.5);
    // From the rocky slope straight to the cairn over the valley (252 m before) and to the stone of Návrší.
    expect(walk({ x: 245, z: 245 }, { x: 270, z: 306 })).toBeLessThan(85);
    expect(walk({ x: 200, z: 245 }, { x: 212, z: 290 })).toBeLessThan(70);
  });

  it('have a wood behind them, no hedge: the edge of Šerý hvozd wanders', () => {
    const { canvas } = generated;
    const wood = GROUND_TYPES.indexOf('forest');
    // How far west the closed wood comes: from here on 24 m of forest floor, clearings up to a third.
    const edges = Array.from({ length: 27 }, (_, k) => {
      const z = 170 + k * 4;
      for (let x = 556; x < 630; x += 0.5) {
        let floor = 0;
        for (let d = 0; d < 24; d += 0.5)
          if (canvas.ground[canvas.indexAt(x + d, z)] === wood) floor++;
        if (canvas.ground[canvas.indexAt(x, z)] === wood && floor >= 32) return x;
      }
      return 630;
    });
    // Rows whose edge lies in one strip 4 m wide: 21 of 27 in release 20261226.1030.
    const inLine = Math.max(
      ...edges.map((from) => edges.filter((x) => x >= from && x <= from + 4).length),
    );
    expect(inLine, edges.join(' ')).toBeLessThan(13);
  });

  it('can be climbed: from the crest of every hill one walks down its back', () => {
    const { canvas } = generated;
    for (const { name, crest } of RIM_HILLS) {
      let open = 0;
      for (const point of crest) {
        canvas.forCircle(point.x, point.z, 14, (index) => {
          open += reached[index] as number;
        });
      }
      expect(open, name).toBeGreaterThan(100);
    }
  });

  it('keep the gates readable: open ground on the road, a crag within sight on both sides', () => {
    const { canvas } = generated;
    const gates = [
      {
        name: 'Lipová brána',
        road: { x: 268, z: 136 },
        sides: [
          { x: 274, z: 96 },
          { x: 274, z: 170 },
        ],
      },
      {
        name: 'Lesní průsek',
        road: { x: 268, z: 65 },
        sides: [
          { x: 268, z: 40 },
          { x: 274, z: 92 },
        ],
      },
      {
        name: 'Smolná brána',
        road: { x: 568, z: 140 },
        sides: [
          { x: 576, z: 104 },
          { x: 578, z: 176 },
        ],
      },
      {
        name: 'Potoční soutěska',
        road: { x: 109, z: 260 },
        sides: [
          { x: 88, z: 272 },
          { x: 172, z: 274 },
        ],
      },
    ];
    for (const { name, road, sides } of gates) {
      expect(reached[canvas.indexAt(road.x, road.z)], name).toBe(1);
      for (const side of sides) {
        let rock = 0;
        canvas.forCircle(side.x, side.z, 14, (index) => {
          if (canvas.blocked[index] && GROUND_TYPES[canvas.ground[index] as number] === 'rock')
            rock++;
        });
        expect(rock / 4, `${name}, crag at ${side.x}, ${side.z}`).toBeGreaterThan(60); // m²
      }
    }
  });
});

describe('creatures behind the hills', () => {
  /** Distance (m) of a point from the ground an aggressive creature sees while it strolls round its home. */
  const reachOf = (mob: string, spawn: Zone['spawns'][number], { x, z }: Point): number => {
    const { ai } = content.mobs[mob]!;
    const seen = (ai.wander_m ?? content.balance.ai.wander_radius_m) + ai.aggro_range;
    if ('center' in spawn && spawn.center)
      return Math.hypot(x - spawn.center.x, z - spawn.center.z) - (spawn.radius ?? 0) - seen;
    const area = WORLD_MOB_AREAS.find(({ name }) => 'area' in spawn && name === spawn.area)?.area;
    if (!area) return Infinity;
    return (
      Math.hypot(Math.max(area.x0 - x, 0, x - area.x1), Math.max(area.z0 - z, 0, z - area.z1)) -
      seen
    );
  };

  it('see nobody who stays in the valley', () => {
    const near: string[] = [];
    for (const spawn of zone.spawns) {
      if (!content.mobs[spawn.mob]!.ai.aggro_range) continue;
      if ('area' in spawn && !WORLD_MOB_AREAS.some(({ name }) => name === spawn.area)) continue;
      if ('center' in spawn && spawn.center && spawn.center.x < 256 && spawn.center.z < 256)
        continue;
      for (let s = 1; s < 256; s += 1) {
        const gap = Math.min(
          reachOf(spawn.mob, spawn, { x: 256, z: s }),
          reachOf(spawn.mob, spawn, { x: s, z: 256 }),
        );
        if (gap < 20) near.push(`${spawn.mob} at ${s}: ${gap.toFixed(1)} m`);
      }
    }
    expect(near).toEqual([]);
  });

  it('stand behind a crag: the straight way to them from the lower land is no way', () => {
    // Foxes of the glades from the rocky slope, vipers of the heath from the pastures, wolves of the dark wood from the glades.
    expect(walk({ x: 245, z: 200 }, { x: 300, z: 200 })).toBeGreaterThan(100);
    expect(walk({ x: 60, z: 250 }, { x: 60, z: 300 })).toBeGreaterThan(80);
    expect(walk({ x: 540, z: 70 }, { x: 610, z: 70 })).toBeGreaterThan(120);
    expect(walk({ x: 540, z: 230 }, { x: 606, z: 230 })).toBeGreaterThan(150);
  });
});
