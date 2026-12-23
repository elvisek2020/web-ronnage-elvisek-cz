/**
 * M6.3 stage 2, walkability audit (docs/milestones/M6.3.md §17.3): what the client draws as solid must be
 * solid in the collision grid. Runs over the REAL compiled map (content bundle from `pnpm content:build`)
 * and the real geometry of the town: every triangle between knee and head height is laid on the grid.
 * The other direction (blocked ground looks blocked) is tools/map-gen/src/south-solid.test.ts.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { ZoneScene } from '@ronnage/content-schema';
import { collisionGridFromRuns } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { createTerrainHeights } from '../world/terrain-heights';
import { buildTownBuilding } from './building-kit';
import { groundLineOf } from './ground-line';
import { KitWriter } from './kit-writer';
import { PropSink } from './prop-sink';
import { addSmallProp } from './small-props';
import { planTownBuildings, planTownSectors } from './town-plan';

const BUNDLE_URL = new URL('../../../../../content/dist/content.bundle.json', import.meta.url);
const KNEE_M = 0.35;
const HEAD_M = 1.6;
/** Samples per metre of the raster. */
const FINE = 8;

interface BundleMap extends ZoneScene {
  nav: { cols: number; rows: number; cell_size_m: number; blocked_runs: number[] };
}

/** Passable on purpose: thin poles, cloth, things below the knee, animals (docs/maps.md). */
const PASSABLE = new Set([
  'lamp_post',
  'clothes_line',
  'shop_sign',
  'boat', // on the water; hulls ashore are checked through their style below
  'clutter:nets',
  'clutter:ropes',
  'clutter:pigeons',
  'clutter:cat',
]);

describe.skipIf(!existsSync(BUNDLE_URL))('the town on the real map (walkability audit)', () => {
  it('has no solid goods, walls or parapets one can walk through', () => {
    const bundle = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as {
      maps: Record<string, BundleMap>;
    };
    const { nav, ...scene } = bundle.maps['map.greenhollow']!;
    const grid = collisionGridFromRuns(nav.cols, nav.rows, nav.cell_size_m, nav.blocked_runs);
    const heights = createTerrainHeights(scene, undefined, { collision: grid });
    const ground = {
      heightAt: (x: number, z: number) => heights.surfaceAt(x, z),
      waterLevelAt: (x: number, z: number) => heights.waterLevelAt(x, z),
    };

    /** Fine squares touched by the triangles between knee and head height. */
    const raster = (p: ArrayLike<number>, index: ArrayLike<number>): Set<number> => {
      const marks = new Set<number>();
      for (let t = 0; t < index.length; t += 3) {
        let poly = [0, 1, 2].map((k) => {
          const i = (index[t + k] as number) * 3;
          return [p[i], p[i + 1], p[i + 2]] as [number, number, number];
        });
        const base = heights.surfaceAt(poly[0]![0], poly[0]![2]);
        for (const [limit, sign] of [
          [base + KNEE_M, 1],
          [base + HEAD_M, -1],
        ] as const) {
          const cut: typeof poly = [];
          poly.forEach((a, i) => {
            const b = poly[(i + 1) % poly.length]!;
            const da = (a[1] - limit) * sign;
            const db = (b[1] - limit) * sign;
            if (da >= 0) cut.push(a);
            if (da >= 0 !== db >= 0) {
              const q = da / (da - db);
              cut.push([a[0] + (b[0] - a[0]) * q, limit, a[2] + (b[2] - a[2]) * q]);
            }
          });
          poly = cut;
        }
        poly.forEach((a, i) => {
          const b = poly[(i + 1) % poly.length]!;
          const steps = Math.ceil(Math.hypot(a[0] - b[0], a[2] - b[2]) * FINE * 1.5) + 1;
          for (let k = 0; k <= steps; k++) {
            const x = a[0] + ((b[0] - a[0]) * k) / steps;
            const z = a[2] + ((b[2] - a[2]) * k) / steps;
            marks.add(Math.floor(z * FINE) * 65_536 + Math.floor(x * FINE));
          }
        });
      }
      return marks;
    };

    const seen = new Map<string, { solid: number; open: number }>();
    const count = (name: string, marks: Set<number>): void => {
      const cells = new Map<number, number>();
      for (const mark of marks) {
        const col = Math.floor((mark % 65_536) / (FINE / 2));
        const row = Math.floor(Math.floor(mark / 65_536) / (FINE / 2));
        const cell = row * grid.cols + col;
        cells.set(cell, (cells.get(cell) ?? 0) + 1);
      }
      const entry = seen.get(name) ?? { solid: 0, open: 0 };
      for (const [cell, covered] of cells) {
        if (covered < (FINE / 2) ** 2 * 0.6) continue;
        // The decks of the piers are walkable by the rules of the map.
        const x = ((cell % grid.cols) + 0.5) * grid.cellSize;
        const z = (Math.floor(cell / grid.cols) + 0.5) * grid.cellSize;
        if (heights.groundTypeAt(x, z) === 'boardwalk') continue;
        entry.solid++;
        if (!grid.blocked[cell]) entry.open++;
      }
      seen.set(name, entry);
    };

    const sectors = planTownSectors(scene.props);
    const plans = planTownBuildings(sectors);
    for (const { kit, small } of sectors) {
      for (const prop of kit) {
        const plan = plans.get(prop);
        if (!plan || !['town_wall', 'bridge', 'round_tower'].includes(prop.model)) continue;
        const line = groundLineOf(plan, ground);
        const w = new KitWriter();
        buildTownBuilding({ plan, w, moving: null, far: false, ...line }, line);
        count(prop.model, raster(w.position, w.indices()));
      }
      for (const prop of small) {
        const name = prop.style ? `${prop.model}:${prop.style}` : prop.model;
        if (PASSABLE.has(name)) continue;
        if (prop.model === 'boat' && prop.style !== 'boat_upturned') continue;
        if (prop.model === 'clothes_line') continue;
        const sink = new PropSink();
        if (!addSmallProp(sink, prop, 'near', ground)) continue;
        const geometry = sink.build();
        const index = geometry?.getIndex();
        if (geometry && index) {
          count(name, raster(geometry.getAttribute('position').array, index.array));
          geometry.dispose();
        }
      }
    }

    let solid = 0;
    let open = 0;
    for (const [name, entry] of seen) {
      solid += entry.solid;
      open += entry.open;
      // One kind of thing nobody blocks shows here first.
      if (entry.solid >= 12) {
        expect(entry.open / entry.solid, `${name}: ${entry.open} of ${entry.solid}`).toBeLessThan(
          0.35,
        );
      }
    }
    expect(solid).toBeGreaterThan(2500);
    expect(open / solid, `${open} of ${solid} solid cells are walkable`).toBeLessThan(0.08);
  }, 60_000);
});
