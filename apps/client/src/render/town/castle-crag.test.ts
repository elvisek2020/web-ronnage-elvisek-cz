/**
 * H1: the skin of broken rock over the cliffs of the castle and the water of its moat, on the REAL map (`content/dist`): nobody who may stand
 * somewhere stands in the rock, the straight planes of the height field are gone, and the moat is one level surface under the bridge.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createFloorField, type FloorField, type ZoneScene } from '@ronnage/content-schema';
import { CASTLE, CASTLE_MOAT, collisionGridFromRuns, inCastleRect } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { MOAT_LEVEL_M } from '../world/moat';
import { createTerrainHeights, type TerrainHeights } from '../world/terrain-heights';
import { buildWaterBlocks, type WaterArrays } from '../world/water-surfaces';
import { buildCrag, CRAG_COLUMN, openIn, type CragArrays, type IsOpen } from './castle-crag';

const BUNDLE_URL = new URL('../../../../../content/dist/content.bundle.json', import.meta.url);
interface BundleMap extends ZoneScene {
  nav: { cols: number; rows: number; cell_size_m: number; blocked_runs: number[] };
}

/** Root mean square distance of points from the plane that fits them best (over their two widest directions). */
function planeRms(points: readonly (readonly [number, number, number])[]): number {
  const n = points.length;
  const mean = [0, 1, 2].map((k) => points.reduce((sum, p) => sum + p[k]!, 0) / n);
  const m = [0, 1, 2].map((i) =>
    [0, 1, 2].map(
      (j) => points.reduce((sum, p) => sum + (p[i]! - mean[i]!) * (p[j]! - mean[j]!), 0) / n,
    ),
  );
  // The smallest eigenvalue of the covariance: twice the trace minus it has the same directions the other way round.
  const trace = m[0]![0]! + m[1]![1]! + m[2]![2]!;
  let v = [0.6, 0.3, 0.7];
  for (let step = 0; step < 200; step++) {
    const next = v.map(
      (own, i) => trace * own - m[i]!.reduce((sum, value, j) => sum + value * v[j]!, 0),
    );
    const length = Math.hypot(...next);
    v = next.map((value) => value / length);
  }
  const least = m.reduce(
    (sum, line, i) => sum + v[i]! * line.reduce((s, value, j) => s + value * v[j]!, 0),
    0,
  );
  return Math.sqrt(Math.max(least, 0));
}

describe.skipIf(!existsSync(BUNDLE_URL))('rock and moat of the castle on the real map', () => {
  let heights: TerrainHeights;
  let isOpen: IsOpen;
  let crag: CragArrays;
  let water: WaterArrays[];
  let floors: FloorField;
  beforeAll(() => {
    const bundle = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as {
      maps: Record<string, BundleMap>;
    };
    const { nav, ...scene } = bundle.maps['map.greenhollow']!;
    const grid = collisionGridFromRuns(nav.cols, nav.rows, nav.cell_size_m, nav.blocked_runs);
    heights = createTerrainHeights(scene, undefined, { collision: grid });
    isOpen = openIn(grid);
    floors = createFloorField(scene.floors);
    crag = buildCrag(heights.fieldAt, isOpen, (x, z) => floors.at(x, z));
    water = buildWaterBlocks(heights, 256);
  });

  it('the skin lies only over land the map closed', () => {
    const { positions, index } = crag;
    const inTheWay: string[] = [];
    const at = (v: number) =>
      [0, 1, 2].map((k) => positions[3 * v + k]!) as [number, number, number];
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [at(index[i]!), at(index[i + 1]!), at(index[i + 2]!)];
      for (const [u, v] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1 / 3, 1 / 3],
        [0.5, 0.5],
      ] as const) {
        const [x, y, z] = [0, 1, 2].map((k) => a[k]! + (b[k]! - a[k]!) * u + (c[k]! - a[k]!) * v);
        // Under a floor of the castle it may be as high as it likes, it stays metres below.
        if (floors.at(x!, z!) !== null) continue;
        if (isOpen(x!, z!) && y! > heights.fieldAt(x!, z!) + 0.06)
          inTheWay.push(
            `${x!.toFixed(1)}, ${z!.toFixed(1)} +${(y! - heights.fieldAt(x!, z!)).toFixed(2)}`,
          );
      }
    }
    expect(inTheWay).toEqual([]);
    expect(index.length / 3).toBeLessThan(25_000);
  });

  it('breaks the cliffs up: next to each other its points stand out of the land by very different measures', () => {
    const { positions } = crag;
    let covered = 0;
    let deep = 0;
    let cliff = 0;
    for (let v = 0; v < positions.length; v += 3) {
      const [x, y, z] = [positions[v]!, positions[v + 1]!, positions[v + 2]!];
      const land = heights.fieldAt(x, z);
      if (land > CASTLE.court - 1 || land < CASTLE.court - 6 || z > 562) continue;
      cliff++;
      if (y > land) covered++;
      if (y > land + 1.2) deep++;
    }
    expect(cliff).toBeGreaterThan(2000);
    expect(covered / cliff).toBeGreaterThan(0.9);
    expect(deep / cliff).toBeGreaterThan(0.2);
    expect(deep / cliff).toBeLessThan(0.9);
  });

  /** Point of a column (0 = behind the crest, the last = the buried foot). */
  const pointOf = (column: number, row: number) =>
    [0, 1, 2].map((k) => crag.positions[3 * (column * CRAG_COLUMN + row) + k]!) as [
      number,
      number,
      number,
    ];
  const columns = () => crag.positions.length / 3 / CRAG_COLUMN;
  const apart = (a: readonly number[], b: readonly number[]) =>
    Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);

  it('leaves no stretch of a cliff flat: every three metres of it stand off the plane laid through them', () => {
    const flat: string[] = [];
    let windows = 0;
    const WIDE = 5;
    const FLAT_M = 0.11;
    let sum = 0;
    for (let first = 0; first + WIDE <= columns(); first += 2) {
      const points: [number, number, number][] = [];
      for (let column = first; column < first + WIDE; column++)
        for (let row = 5; row < CRAG_COLUMN - 1; row++) points.push(pointOf(column, row));
      const ys = points.map(([, y]) => y);
      const [a, b] = [pointOf(first, 5), pointOf(first + WIDE - 1, 5)];
      // A step to the next crest, or no cliff here at all.
      if (apart(a, b) > 8 || Math.max(...ys) - Math.min(...ys) < 3.5) continue;
      // Under the bridge and at the sinking end in the east there is less of it.
      if (Math.abs(a[0] - CASTLE.x) < 5 || a[0] > 985) continue;
      windows++;
      const off = planeRms(points);
      sum += off;
      if (off < FLAT_M) flat.push(`${a[0].toFixed(1)}, ${a[2].toFixed(1)}: ${off.toFixed(2)}`);
    }
    expect(windows).toBeGreaterThan(150);
    expect(flat).toEqual([]);
    expect(sum / windows).toBeGreaterThan(0.27);
  });

  it('is torn out nowhere: the feet of two columns next to each other lie side by side', () => {
    const torn: string[] = [];
    for (let column = 0; column + 1 < columns(); column++) {
      const [a, b] = [pointOf(column, 3), pointOf(column + 1, 3)];
      // From one crest to the next there is no rock.
      if (apart(a, b) > 6) continue;
      const [c, d] = [pointOf(column, CRAG_COLUMN - 1), pointOf(column + 1, CRAG_COLUMN - 1)];
      if (apart(c, d) > 2.2)
        torn.push(`${c[0].toFixed(1)}, ${c[2].toFixed(1)}: ${apart(c, d).toFixed(1)}`);
    }
    expect(torn).toEqual([]);
  });

  it('covers the strip between its edge and the walls without a hole', () => {
    const holes: string[] = [];
    let strip = 0;
    for (let column = 0; column < columns(); column++) {
      // A bank one looks at from the ground on top of it covers nothing behind its edge.
      if (apart(pointOf(column, 0), pointOf(column, 2)) < 0.01) continue;
      for (let row = 0; row <= 3; row++) {
        const [x, y, z] = pointOf(column, row);
        // The end of the crest in the east sinks into the land.
        if (x > 985 || floors.at(x, z) !== null) continue;
        if (Math.abs(x - 954) < 5 || heights.fieldAt(x, z) < CASTLE.court - 0.1) continue;
        strip++;
        if (y < heights.surfaceAt(x, z) + 0.02) holes.push(`${x.toFixed(1)}, ${z.toFixed(1)}`);
      }
    }
    expect(strip).toBeGreaterThan(400);
    expect(holes).toEqual([]);
  });

  it('the moat is one level surface, also under the bridge, and never hangs over a bank one walks on', () => {
    const inMoat = (x: number, z: number) => CASTLE_MOAT.some((arm) => inCastleRect(arm, x, z));
    let points = 0;
    const wrong: string[] = [];
    for (const { positions, depths } of water)
      for (let v = 0; v < positions.length / 3; v++) {
        const [x, y, z] = [positions[3 * v]!, positions[3 * v + 1]!, positions[3 * v + 2]!];
        if (!inMoat(x, z)) continue;
        points++;
        if (Math.abs(y - MOAT_LEVEL_M) > 1e-3) wrong.push(`${x}, ${z} at ${y}`);
        // Over the waterline it is not drawn (`waterDepth` ≤ 0).
        if (depths[v]! > 0 && heights.groundAt(x, z) > y + 0.01)
          wrong.push(`${x}, ${z} in the bank`);
      }
    expect(wrong).toEqual([]);
    expect(points).toBeGreaterThan(800);
    for (const x of [952.5, 954, 955.5])
      expect(heights.waterLevelAt(x, 568), `${x}`).toBeCloseTo(MOAT_LEVEL_M);
    expect(heights.groundTypeAt(954, 568)).toBe('cobble');
  });
});
