/**
 * M4.17 §2 W6 (./waters): the land meets every water on one level, so the client can draw even surfaces. Read
 * from the quantised field, as the client does; the surface itself is tested in
 * apps/client/src/render/world/water-level.test.ts.
 */
import { GROUND_TYPES } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { nearestOnPolyline, pointAt, polylineLength } from './canvas';
import { lakeDistance, rimDepth } from './height-grid';
import {
  COLS,
  DEFAULT_SEED,
  generateGreenhollow,
  LAKE,
  PIERS,
  STAG_FORD,
  STAG_ISLE,
  type GeneratedMap,
} from './index';

let generated: GeneratedMap;
let field: GeneratedMap['south']['field'];
beforeAll(() => {
  generated = generateGreenhollow();
  field = generated.south.field;
}, 120_000);

const groundAt = (x: number, z: number) =>
  GROUND_TYPES[generated.canvas.ground[generated.canvas.indexAt(x, z)] as number] as string;

describe('the waters of the old land', () => {
  it('the lake: one shore line all round, deep water behind it, no wall of water at the bank', () => {
    let shore = 0;
    for (let k = 0; k < 1440; k++) {
      const angle = (k * Math.PI) / 720;
      const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
      const x = LAKE.x + (LAKE.rx + 0.75) * dx;
      const z = LAKE.z + (LAKE.rz + 0.75) * dz;
      if (groundAt(x, z) === 'boardwalk') continue;
      shore++;
      expect(Math.abs(field.at(x, z) - LAKE.shore), `(${x}, ${z})`).toBeLessThan(0.02);
    }
    expect(shore).toBeGreaterThan(1400);
    expect(field.at(480, 480)).toBeLessThan(-5);
    expect(LAKE.shore - LAKE.surface).toBeCloseTo(0.15);
  });

  it('rivers never climb, and both banks lie on their level', () => {
    for (const river of generated.heights.rivers) {
      const length = polylineLength(river.points);
      let low = Infinity;
      let off = 0;
      let banks = 0;
      // The last metres of the Mlžná run in the notch of the rim (next test).
      for (let s = 2; s < length - (river.id === 'mlzna' ? 44 : 4); s += 2) {
        const p = pointAt(river.points, s);
        const q = pointAt(river.points, s + 1);
        const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
        const levels: number[] = [];
        for (const side of [-1, 1]) {
          const out = side * (river.halfWidth(s) + 1);
          const x = p.x - ((q.z - p.z) / l) * out;
          const z = p.z + ((q.x - p.x) / l) * out;
          if (x < 0 || (x < 256 && z < 260) || lakeDistance(x, z) < 0) continue;
          if (['water', 'bridge', 'ford'].includes(groundAt(x, z))) continue;
          levels.push(field.at(x, z));
        }
        if (levels.length === 0) continue;
        const level = Math.min(...levels);
        expect(level, `${river.id} at ${s} m`).toBeLessThan(low + 0.08);
        low = Math.min(low, level);
        if (levels.length === 2) {
          banks++;
          if (Math.abs((levels[0] as number) - (levels[1] as number)) > 0.12) off++;
        }
      }
      expect(off / banks, `${river.id}: banks of different height`).toBeLessThan(0.05);
    }
  });

  it('the Mlžná leaves the world through a notch: water and rock, closed', () => {
    const river = generated.heights.rivers.find(({ id }) => id === 'mlzna')!;
    for (let x = 0.25; x < 16; x += 0.5) {
      let water = 0;
      for (let z = 740; z < 820; z += 0.5) {
        const index = generated.canvas.indexAt(x, z);
        expect(generated.canvas.blocked[index], `(${x}, ${z})`).toBe(1);
        if (groundAt(x, z) !== 'water') continue;
        water++;
        const { s } = nearestOnPolyline(river.points, x, z);
        expect(field.at(x, z)).toBeLessThan((river.profile.values.at(-1) as number) + 0.6);
        expect(s).toBeGreaterThan(0);
      }
      expect(water).toBeGreaterThan(8);
    }
  });

  it('pools of the marsh lie level, inside the marsh, and none is cut off by a straight line', () => {
    const { pools } = generated.heights;
    expect(pools.length).toBeGreaterThan(12);
    let cells = 0;
    for (const { cells: pool } of pools) {
      const heights = pool.map(({ x, z }) => field.at(x, z));
      expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(0.25);
      for (const { x, z } of pool) {
        expect(rimDepth(x, z, DEFAULT_SEED)).toBeLessThan(0);
        expect(x < 340 && z < 760).toBe(true);
      }
      cells += pool.length;
      // Cut straight = many shore cells on one line of the grid (24 m in release 20261223.1230).
      const rows = new Map<number, number>();
      const cols = new Map<number, number>();
      const has = new Set(pool.map(({ x, z }) => `${x}:${z}`));
      for (const { x, z } of pool) {
        if (!has.has(`${x}:${z - 0.5}`) || !has.has(`${x}:${z + 0.5}`))
          rows.set(z, (rows.get(z) ?? 0) + 1);
        if (!has.has(`${x - 0.5}:${z}`) || !has.has(`${x + 0.5}:${z}`))
          cols.set(x, (cols.get(x) ?? 0) + 1);
      }
      const longest = Math.max(...rows.values(), ...cols.values());
      expect(longest / 2, `pool at (${pool[0]?.x}, ${pool[0]?.z})`).toBeLessThan(18);
    }
    expect(cells / 4).toBeGreaterThan(3000); // m²: it is a marsh
  });

  it('piers, islet and stone ford lie where the plan wants them', () => {
    for (const { b, height } of PIERS) expect(field.at(b.x - 1, b.z)).toBeCloseTo(height, 1);
    expect(field.at(STAG_ISLE.x, STAG_ISLE.z)).toBeCloseTo(STAG_ISLE.height, 1);
    expect(field.at(572, 430)).toBeCloseTo(STAG_FORD.height, 1);
    expect(groundAt(572, 430)).toBe('ford');
    expect(COLS).toBe(2048);
  });
});
