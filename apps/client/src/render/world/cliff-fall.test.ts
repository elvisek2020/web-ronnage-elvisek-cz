/**
 * The falls of the mountains on the REAL map (`content/dist`): the owner saw Bílá stužka from the castle as a thin sheet hanging in the air
 * twenty metres before its cliff, between two floating boulders, with no water coming to its edge.
 */
import { existsSync, readFileSync } from 'node:fs';
import { worldGuideOf, type MapProp, type ZoneScene } from '@ronnage/content-schema';
import { collisionGridFromRuns } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { openIn } from '../town/castle-crag';
import { buildCoastFall } from './coast-fall';
import {
  CLIFF_COLUMNS,
  buildCliffWater,
  buildFallCliff,
  drawnLand,
  fallCorridor,
  fallWater,
  foamLevel,
  planCliffFalls,
  type CliffFall,
  type FallCliffArrays,
  type IsOpen,
} from './cliff-fall';
import { fakeAtmosphereUniforms } from './fake-uniforms';
import { createMountainRing, landWithMountains } from './mountain-ring';
import { sectorInstances } from './scatter-layer';
import { seaSidesOf, zoneOpenings } from './sea-field';
import { createTerrainHeights, type TerrainHeights } from './terrain-heights';
import { waterfallPool } from './waterfalls';

const BUNDLE_URL = new URL('../../../../../content/dist/content.bundle.json', import.meta.url);
interface BundleMap extends ZoneScene {
  nav: { cols: number; rows: number; cell_size_m: number; blocked_runs: number[] };
}
/** The rock lies at most this far behind the falling water (m). */
const BEHIND_M = 3.5;
/** One steps over a stone of this height (m). */
const STEP_M = 0.45;

type Point = [number, number, number];
const corners = ({ positions, index }: FallCliffArrays, k: number): [Point, Point, Point] =>
  [0, 1, 2].map((i) => {
    const v = index[k + i]! * 3;
    return [positions[v]!, positions[v + 1]!, positions[v + 2]!];
  }) as [Point, Point, Point];

/** Metres from a point straight back (against the way the water falls) to the rock, Infinity without any. */
function rockBehind(rock: FallCliffArrays, [x, y, z]: Point, dirX: number, dirZ: number): number {
  let near = Infinity;
  for (let k = 0; k < rock.index.length; k += 3) {
    // In the plane across the flow: (aside, up), and how far back each corner lies.
    const [a, b, c] = corners(rock, k).map(([px, py, pz]) => [
      (px - x) * dirZ - (pz - z) * dirX,
      py - y,
      -((px - x) * dirX + (pz - z) * dirZ),
    ]) as [Point, Point, Point];
    const area = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(area) < 1e-9) continue;
    const u = ((b[1] - c[1]) * -c[0] + (c[0] - b[0]) * -c[1]) / area;
    const v = ((c[1] - a[1]) * -c[0] + (a[0] - c[0]) * -c[1]) / area;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const back = u * a[2] + v * b[2] + (1 - u - v) * c[2];
    if (back > -0.6 && back < near) near = back;
  }
  return near;
}

/** Height of the highest rock over a point of the map, -Infinity without any. */
function rockUnder(rock: FallCliffArrays, x: number, z: number): number {
  let top = -Infinity;
  for (let k = 0; k < rock.index.length; k += 3) {
    const [a, b, c] = corners(rock, k);
    const area = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    if (Math.abs(area) < 1e-9) continue;
    const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / area;
    const v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / area;
    if (u < 0 || v < 0 || u + v > 1) continue;
    top = Math.max(top, u * a[1] + v * b[1] + (1 - u - v) * c[1]);
  }
  return top;
}

describe.skipIf(!existsSync(BUNDLE_URL))('falls of the mountains on the real map', () => {
  let scene: ZoneScene;
  let heights: TerrainHeights;
  let land: (x: number, z: number) => number;
  let isOpen: IsOpen;
  let falls: CliffFall[];
  let rocks: FallCliffArrays[];
  let grid: ReturnType<typeof collisionGridFromRuns>;
  const at = (x: number) => falls.find(({ prop }) => prop.x === x)!;
  beforeAll(() => {
    const bundle = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as {
      maps: Record<string, BundleMap>;
    } & Parameters<typeof worldGuideOf>[0];
    const towns = Object.values(worldGuideOf(bundle).zones).flatMap(({ town }) => town ?? []);
    const { nav, ...rest } = bundle.maps['map.greenhollow']!;
    scene = rest;
    grid = collisionGridFromRuns(nav.cols, nav.rows, nav.cell_size_m, nav.blocked_runs);
    heights = createTerrainHeights(scene, undefined, { collision: grid });
    const { width_m: width, depth_m: depth } = scene;
    const backdrop = scene.props.filter(({ x, z }) => x < 0 || z < 0 || x > width || z > depth);
    const ring = createMountainRing(
      width,
      depth,
      heights.fieldAt,
      backdrop,
      fakeAtmosphereUniforms(),
      // The town of Lipovec and the sea, as in the game: the mountains step back from them.
      towns,
      zoneOpenings(heights.ground),
      seaSidesOf(heights.ground),
    );
    land = landWithMountains(heights, ring, backdrop, width, depth);
    isOpen = openIn(grid);
    falls = planCliffFalls(scene.props, land, heights.surfaceAt, heights.waterLevelAt);
    rocks = falls.map((fall) => buildFallCliff([fall], land, isOpen));
  });

  it('are the two steps of Bílá stužka and Lipový vodopád', () => {
    expect(falls.map(({ prop }) => prop.x).sort((a, b) => a - b)).toEqual([120, 984, 1042]);
  });

  it('have rock right behind the water over the whole drop', () => {
    for (const [k, { prop, plan }] of falls.entries()) {
      const { lip, foot, dirX, dirZ, width } = plan;
      const water = buildCoastFall(plan);
      let checked = 0;
      for (let v = 0; v < water.info.length / 3; v++) {
        const drop = water.info[v * 3]!;
        // The last metre stands in the foam.
        if (drop < 0.02 || drop > 0.95) continue;
        const point = [0, 1, 2].map((i) => water.positions[v * 3 + i]!) as Point;
        const back = rockBehind(rocks[k]!, point, dirX, dirZ);
        const where = `${prop.x}: ${point.map((n) => n.toFixed(1)).join(', ')}`;
        expect(back, where).toBeLessThan(BEHIND_M);
        // Never in the rock but for its bow.
        expect(back, where).toBeGreaterThan(-0.6);
        checked++;
      }
      expect(checked).toBeGreaterThan(300);
      expect(lip[1] - foot[1]).toBeGreaterThan(30);
      // And beside it, so no edge of the sheet stands in the air.
      for (const share of [0.25, 0.5, 0.75])
        for (const side of [-1, 1]) {
          const aside = side * (width / 2 + 2.5);
          const point: Point = [
            foot[0] + dirZ * aside + dirX * 2,
            foot[1] + (lip[1] - foot[1]) * share,
            foot[2] - dirX * aside + dirZ * 2,
          ];
          expect(rockBehind(rocks[k]!, point, dirX, dirZ)).toBeLessThan(11);
        }
    }
    // Where the sheet hung before, above the pool at the place of the prop, nothing is near.
    const { prop, plan } = at(984);
    const k = falls.indexOf(at(984));
    const old = rockBehind(rocks[k]!, [prop.x, 55, prop.z], plan.dirX, plan.dirZ);
    expect(old).toBeGreaterThan(15);
  });

  it('are fed: a stream on a bed of rock comes to every edge, downhill all the way', () => {
    for (const [k, { prop, plan, above }] of falls.entries()) {
      const { stream, lip } = plan;
      let length = 0;
      for (let i = 1; i < stream.length; i++) {
        const [a, b] = [stream[i - 1]!, stream[i]!];
        expect(b[1], `${prop.x}`).toBeLessThanOrEqual(a[1] + 1e-6);
        length += Math.hypot(b[0] - a[0], b[2] - a[2]);
        expect(b[1] - land(b[0], b[2]), `${prop.x} over the land`).toBeGreaterThan(0.3);
        // The bed: rock less than a metre under the water, never over it.
        const deep = b[1] - rockUnder(rocks[k]!, b[0], b[2]);
        expect(deep, `${prop.x} bed at ${b[0].toFixed(1)}`).toBeGreaterThan(0.05);
        expect(deep, `${prop.x} bed at ${b[0].toFixed(1)}`).toBeLessThan(1);
      }
      expect(length).toBeGreaterThan(12);
      expect(lip).toEqual(stream.at(-1));
      if (!above) continue;
      // The lower one begins where the upper one lands.
      const foot = at(above.x).plan.foot;
      expect(Math.hypot(stream[0]![0] - foot[0], stream[0]![2] - foot[2])).toBeLessThan(1);
      expect(stream[0]![1]).toBeCloseTo(foot[1], 5);
    }
    expect(at(984).above?.x).toBe(1042);
  });

  it('Bílá stužka lands in its pool: level water from the foot to the outlet, no brook between them', () => {
    const { plan, brook, landing, prop } = at(984);
    expect(brook).toEqual([]);
    expect(at(120).brook.length).toBeGreaterThan(3);
    const [x, y, z] = plan.foot;
    const level = heights.waterLevelAt(970, 470);
    expect(Math.abs(y - level)).toBeLessThan(0.4);
    for (let px = 963; px < x - 1; px += 0.5)
      expect(heights.waterLevelAt(px, z), `${px}`).toBeCloseTo(level, 1);
    // As wide as the falling water right before the foot.
    for (const share of [-0.4, 0.4])
      expect(heights.waterLevelAt(x - 3, z + share * plan.width)).toBeCloseTo(level, 1);
    expect(prop.x - landing).toBeCloseTo(x, 3);
  });

  it('run on from the foot to the next water, so shallow that one walks through', () => {
    for (const fall of falls) {
      if (fall.brook.length === 0) continue;
      const [x, z] = fall.brook.at(-1)!;
      expect(heights.waterLevelAt(x, z), `${fall.prop.x}`).not.toBeNaN();
      const { positions, info } = buildCliffWater(fall, land, heights.waterLevelAt);
      const fallOnly = buildCoastFall(fall.plan).positions.length;
      expect(positions.length).toBeGreaterThan(fallOnly);
      for (let v = fallOnly; v < positions.length; v += 3) {
        const [px, y, pz] = [positions[v]!, positions[v + 1]!, positions[v + 2]!];
        expect(info[v]).toBeLessThan(0);
        // Not to the knee, in a dip of the land.
        if (isOpen(px, pz)) expect(y - land(px, pz), `${px}, ${pz}`).toBeLessThan(0.47);
      }
    }
  });

  it('run over the land, nowhere under it: no stone of the bank comes through the brook, and no plant grows in it', () => {
    const drawn = drawnLand(land);
    const isWet = fallWater(falls);
    for (const fall of falls) {
      if (fall.brook.length === 0) continue;
      const { positions, info, run, index } = buildCliffWater(fall, land, heights.waterLevelAt);
      const first = buildCoastFall(fall.plan).positions.length / 3;
      let checked = 0;
      for (let k = 0; k < index.length; k += 3) {
        const at = [index[k]!, index[k + 1]!, index[k + 2]!];
        // The water that is seen: not its thin edge, nor its end in the water it runs to.
        if (at.some((v) => v < first || info[v * 3 + 1]! < 0.3)) continue;
        if (at.some((v) => Math.abs(run[v * 3]! / run[v * 3 + 1]!) > 0.75)) continue;
        const parts = Array.from({ length: 45 }, (_, n) => [(n % 9) / 8, Math.floor(n / 9) / 8]);
        for (const [p, q] of parts) {
          const [u, v] = p! + q! > 1 ? [1 - p!, 1 - q!] : [p!, q!];
          const share = [u, v, 1 - u - v];
          const [x, y, z] = [0, 1, 2].map((i) =>
            at.reduce((sum, corner, c) => sum + share[c]! * positions[corner * 3 + i]!, 0),
          ) as Point;
          // Right at the foot the foam lies over it.
          if (Math.hypot(x - fall.plan.foot[0], z - fall.plan.foot[2]) < 2.5) continue;
          expect(y - drawn(x, z), `${x.toFixed(1)}, ${z.toFixed(1)}`).toBeGreaterThan(0);
          expect(isWet(x, z)).toBe(true);
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(200);
    }
  });

  it('have no rock where somebody may stand, over the pool or higher than a step beside the brook', () => {
    for (const rock of rocks)
      for (let k = 0; k < rock.index.length; k += 3) {
        const [a, b, c] = corners(rock, k);
        for (const [u, v] of [
          [1, 0],
          [0, 1],
          [0, 0],
          [0.5, 0.5],
          [0.5, 0],
          [0, 0.5],
          [0.33, 0.33],
        ] as const) {
          // prettier-ignore
          const w = 1 - u - v;
          const [x, y, z] = [0, 1, 2].map((i) => u * a[i]! + v * b[i]! + w * c[i]!) as Point;
          if (!isOpen(x, z) && Number.isNaN(heights.waterLevelAt(x, z))) continue;
          expect(y - heights.surfaceAt(x, z), `${x}, ${z}`).toBeLessThan(STEP_M);
        }
      }
  });

  it('sink into the cliff at the sides: no rim of the rock hangs in the air, and there it looks like the land', () => {
    for (const [k, rock] of rocks.entries()) {
      // The skin is the grid at the start of the mesh, the loose blocks come after it. Its first and last column are its rim and look like the land.
      const isRim = (v: number) => rock.land[v * 4 + 3] === 1;
      let rows = 0;
      while (isRim(rows * CLIFF_COLUMNS) && isRim((rows + 1) * CLIFF_COLUMNS - 1)) rows++;
      expect(rows).toBeGreaterThan(25);
      for (let row = 0; row < rows; row++)
        for (const column of [0, CLIFF_COLUMNS - 1]) {
          const v = row * CLIFF_COLUMNS + column;
          const [x, y, z] = [0, 1, 2].map((i) => rock.positions[v * 3 + i]!) as Point;
          expect(y - land(x, z), `${falls[k]!.prop.x}: ${x}, ${y}, ${z}`).toBeLessThan(0);
        }
      // The crest never stands out over the front under it like a cloak: a block may, by its own depth.
      const { dirX, dirZ } = falls[k]!.plan;
      for (let v = 0; v < (rows - 1) * CLIFF_COLUMNS; v++) {
        const [upper, lower] = [v, v + CLIFF_COLUMNS].map((w) =>
          [0, 1, 2].map((i) => rock.positions[w * 3 + i]!),
        ) as [Point, Point];
        if (lower[1] >= upper[1] || upper[1] < land(upper[0], upper[2])) continue;
        const out = (lower[0] - upper[0]) * dirX + (lower[2] - upper[2]) * dirZ;
        expect(
          out,
          `${falls[k]!.prop.x}: ${upper.map((n) => n.toFixed(1)).join(', ')}`,
        ).toBeGreaterThan(-3);
      }
      // No triangle of the front is drawn out into a spike.
      for (let i = 0; i < rock.index.length; i += 3) {
        const [a, b, c] = corners(rock, i);
        const edges = [
          Math.hypot(...a.map((n, o) => n - b[o]!)),
          Math.hypot(...b.map((n, o) => n - c[o]!)),
          Math.hypot(...c.map((n, o) => n - a[o]!)),
        ];
        const middle = [0, 1, 2].map((o) => (a[o]! + b[o]! + c[o]!) / 3) as Point;
        if (middle[1] < land(middle[0], middle[2])) continue;
        expect(
          Math.max(...edges),
          `${falls[k]!.prop.x}: ${middle.map((n) => n.toFixed(1)).join(', ')}`,
        ).toBeLessThan(7.5);
      }
    }
  });

  it('boil at the foot: foam under every strand, never up the rock behind it', () => {
    for (const { prop, plan } of falls) {
      const below = falls.find((other) => other.above === prop);
      const pool = waterfallPool(plan, foamLevel(land, plan.foot, below)).getAttribute('position');
      let [left, right] = [0, 0];
      for (let v = 0; v < pool.count; v++) {
        const [x, y, z] = [pool.getX(v), pool.getY(v), pool.getZ(v)];
        const across = (x - plan.foot[0]) * plan.dirZ - (z - plan.foot[2]) * plan.dirX;
        [left, right] = [Math.min(left, across), Math.max(right, across)];
        if (!below) expect(y - plan.foot[1]).toBeLessThan(0.7);
      }
      const water = buildCoastFall(plan);
      for (let v = 0; v < water.info.length / 3; v++) {
        if (water.info[v * 3]! < 0.99) continue;
        const [x, z] = [water.positions[v * 3]!, water.positions[v * 3 + 2]!];
        const across = (x - plan.foot[0]) * plan.dirZ - (z - plan.foot[2]) * plan.dirX;
        expect(across).toBeGreaterThan(left);
        expect(across).toBeLessThan(right);
      }
    }
  });

  it('show their faces to whoever looks at them, and cost little', () => {
    for (const [k, rock] of rocks.entries()) {
      const { dirX, dirZ } = falls[k]!.plan;
      let [out, up] = [0, 0];
      for (let i = 0; i < rock.index.length; i += 3) {
        const [a, b, c] = corners(rock, i);
        const [p, q] = [b, c].map((point) => point.map((n, axis) => n - a[axis]!)) as [
          Point,
          Point,
        ];
        up += p[2] * q[0] - p[0] * q[2];
        out += (p[1] * q[2] - p[2] * q[1]) * dirX + (p[0] * q[1] - p[1] * q[0]) * dirZ;
      }
      expect(out).toBeGreaterThan(0);
      expect(up).toBeGreaterThan(0);
      expect(rock.positions.every(Number.isFinite)).toBe(true);
      expect(rock.index.length / 3).toBeLessThan(5500);
    }
  });

  it('keep the trees and boulders the client adds off the water and its rock', () => {
    const isBare = fallCorridor(scene.props, 12);
    expect(isBare(1012, 470)).toBe(true);
    expect(isBare(1012, 500)).toBe(false);
    const count = (source: Parameters<typeof sectorInstances>[0]) => {
      let inside = 0;
      for (const list of sectorInstances(source, 7, 3).values())
        for (let i = 0; i < list.length; i += 6)
          if (!isOpen(list[i]!, list[i + 2]!) && isBare(list[i]!, list[i + 2]!) && list[i]! > 995)
            inside++;
      return inside;
    };
    expect(count({ heights, collision: grid })).toBeGreaterThan(
      count({ heights, collision: grid, isBare }),
    );
  });
});

describe('a fall on level land', () => {
  it('still gets an edge, a foot and its rock', () => {
    const prop: MapProp = {
      model: 'waterfall',
      x: 30,
      z: -4,
      rot: 0,
      scale: 1,
      width: 6,
      height: 20,
    };
    const [fall] = planCliffFalls(
      [prop],
      () => 0,
      () => 0,
      () => Number.NaN,
    );
    expect(fall!.plan.lip[1] - fall!.plan.foot[1]).toBeGreaterThan(18);
    expect(fall!.brook).toEqual([]);
    expect(buildFallCliff([fall!], () => 0).positions.every(Number.isFinite)).toBe(true);
  });
});
