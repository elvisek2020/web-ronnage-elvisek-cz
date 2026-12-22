/**
 * M6.2 review fix (docs/milestones/M6.2.md §10.2, ADR 0039): the client-only rock relief must never
 * change the drawn height of a walkable nav cell. Runs over the REAL compiled map (content bundle
 * from `pnpm content:build`, which CI runs before the tests), so later polish rounds cannot lift
 * walkable ground onto a cliff face again.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { ZoneScene } from '@ronnage/content-schema';
import { collisionGridFromRuns, type CollisionGrid } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { createTerrainHeights } from './terrain-heights';

const BUNDLE_URL = new URL('../../../../../content/dist/content.bundle.json', import.meta.url);
const MAP_ID = 'map.greenhollow';
/** Largest allowed |relief − raw field| on a walkable cell (m). */
const MAX_WALKABLE_DELTA_M = 0.3;

interface BundleMap extends ZoneScene {
  nav: { cols: number; rows: number; cell_size_m: number; blocked_runs: number[] };
}

function loadMap(): { scene: ZoneScene; grid: CollisionGrid } {
  const bundle = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as {
    maps: Record<string, BundleMap>;
  };
  const map = bundle.maps[MAP_ID];
  if (!map) throw new Error(`${MAP_ID} missing from the content bundle`);
  const { nav, ...scene } = map;
  return {
    scene,
    grid: collisionGridFromRuns(nav.cols, nav.rows, nav.cell_size_m, nav.blocked_runs),
  };
}

describe.skipIf(!existsSync(BUNDLE_URL))('rock relief on the real map (M6.2 review fix)', () => {
  it('keeps every walkable nav cell at the raw field height, still shapes blocked rock', () => {
    const { scene, grid } = loadMap();
    const heights = createTerrainHeights(scene, undefined, { collision: grid });
    let worst = 0;
    let worstAt = '';
    let shaped = 0;
    const { cols, rows, cellSize, blocked } = grid;
    for (let row = 0; row < rows; row++) {
      const z = (row + 0.5) * cellSize;
      for (let col = 0; col < cols; col++) {
        const x = (col + 0.5) * cellSize;
        if (blocked[row * cols + col]) {
          // Sparse sample of blocked ground: the relief must still exist there.
          if ((row & 15) === 0 && (col & 15) === 0 && heights.rockAt(x, z) > 0.5) shaped++;
          continue;
        }
        const delta = Math.abs(heights.fieldAt(x, z) - heights.rawFieldAt(x, z));
        if (delta > worst) {
          worst = delta;
          worstAt = `${x}, ${z}`;
        }
      }
    }
    expect(worst, `worst walkable cell at ${worstAt}`).toBeLessThan(MAX_WALKABLE_DELTA_M);
    expect(shaped).toBeGreaterThan(50);
  });

  it('draws no rock relief at all when the walkability is unknown (grid failed to load)', () => {
    const { scene } = loadMap();
    const heights = createTerrainHeights(scene, undefined, { collision: null });
    for (const [x, z] of [
      [254.75, 88.75],
      [67.25, 254.75],
      [928.25, 419.75],
    ] as const) {
      expect(heights.fieldAt(x, z)).toBe(heights.rawFieldAt(x, z));
      expect(heights.rockAt(x, z)).toBe(0);
    }
  });
});
