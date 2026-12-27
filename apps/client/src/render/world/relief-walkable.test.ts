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

  it('lets the bed fall beside the pier of Brodec, where the tide bares it, and moves no ground anybody walks on', () => {
    const { scene, grid } = loadMap();
    const { tide, ...without } = scene;
    expect(tide).toBeDefined();
    const [now, was] = [scene, without as ZoneScene].map((map) =>
      createTerrainHeights(map, undefined, { collision: grid }),
    ) as [ReturnType<typeof createTerrainHeights>, ReturnType<typeof createTerrainHeights>];
    const { cols, rows, cellSize, blocked } = grid;
    let moved = 0;
    for (let row = Math.floor(1380 / cellSize); row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const [x, z] = [(col + 0.5) * cellSize, (row + 0.5) * cellSize];
        const fell = was.groundAt(x, z) - now.groundAt(x, z);
        if (fell === 0) continue;
        moved++;
        expect(blocked[row * cols + col], `${x}, ${z}`).toBeTruthy();
        expect(Math.hypot(x - 498, z - 1656), `${x}, ${z}`).toBeLessThan(20);
      }
    }
    expect(moved).toBeGreaterThan(20);
    // The planks under the edge of the pier (z 1660) are free down to the foot, which stays over low water.
    for (const z of [1652, 1660]) {
      const foot = now.groundAt(500, z);
      expect(foot).toBeLessThan(-0.8);
      expect(foot).toBeGreaterThan(-1);
    }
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
