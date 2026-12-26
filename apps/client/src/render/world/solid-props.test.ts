/**
 * M4.17 (docs/milestones/M4.17.md §2 W7.3), the walkability audit of what the client draws on the old land:
 * trunks, boulders, ruins, fences, palisades and tents must be solid in the collision grid, or one walks
 * through them. Real map (`content/dist`), real placement. The other direction (closed land looks closed) is
 * tools/map-gen/src/north-solid.test.ts, the town of the coast ../town/solid-collision.test.ts.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { ZoneScene } from '@ronnage/content-schema';
import { collisionGridFromRuns, type CollisionGrid } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { propPrimitives } from '../props';
import { SECTOR_M, sectorInstances } from './scatter-layer';
import { createTerrainHeights, type TerrainHeights } from './terrain-heights';
import { onVolcanoWall } from './volcano-wall';

const BUNDLE_URL = new URL('../../../../../content/dist/content.bundle.json', import.meta.url);
const OLD_LAND_M = 1000;
const KNEE_M = 0.35;
const HEAD_M = 1.6;

interface BundleMap extends ZoneScene {
  nav: { cols: number; rows: number; cell_size_m: number; blocked_runs: number[] };
}

/** Passable on purpose, or no walls of their own (docs/maps.md); bridges and docks carry who walks there. */
const PASSABLE = new Set([
  'signpost',
  'bush',
  'bridge',
  'dock',
  'waterfall',
  'ruin_arch',
  'clutter',
]);

describe.skipIf(!existsSync(BUNDLE_URL))('things of the old land (walkability audit)', () => {
  let scene: ZoneScene;
  let grid: CollisionGrid;
  let heights: TerrainHeights;
  const blocked = (x: number, z: number): boolean =>
    grid.blocked[Math.floor(z / grid.cellSize) * grid.cols + Math.floor(x / grid.cellSize)] !== 0;
  /** A cell of the grid within half a metre: slanted canvas and stones reach a little over theirs. */
  const solidNear = (x: number, z: number): boolean =>
    [-0.5, 0, 0.5].some((dx) => [-0.5, 0, 0.5].some((dz) => blocked(x + dx, z + dz)));
  beforeAll(() => {
    const bundle = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as {
      maps: Record<string, BundleMap>;
    };
    const { nav, ...rest } = bundle.maps['map.greenhollow']!;
    scene = rest;
    grid = collisionGridFromRuns(nav.cols, nav.rows, nav.cell_size_m, nav.blocked_runs);
    heights = createTerrainHeights(scene, undefined, { collision: grid });
  });

  it('nobody walks through a trunk or a boulder of the woods and slopes', () => {
    let solid = 0;
    const open: string[] = [];
    for (let sz = 0; sz * SECTOR_M < OLD_LAND_M; sz++) {
      for (let sx = 0; sx < 8; sx++) {
        for (const [kind, list] of sectorInstances({ heights, collision: grid }, sx, sz)) {
          // Small stones are stepped over, low plants walked through.
          if (kind === 'bush' || kind === 'reeds' || kind === 'rock_small') continue;
          for (let i = 0; i < list.length; i += 6) {
            const x = list[i] as number;
            const z = list[i + 2] as number;
            if (z >= OLD_LAND_M) continue;
            solid++;
            if (!blocked(x, z)) open.push(`${kind} ${x.toFixed(1)}, ${z.toFixed(1)}`);
          }
        }
      }
    }
    expect(solid).toBeGreaterThan(2000);
    expect(open.length, open.slice(0, 12).join(' | ')).toBeLessThanOrEqual(5);
  });

  it('nothing grows or lies on the bare wall of the volcano, and that wall is closed ground everywhere', () => {
    const open: string[] = [];
    let wall = 0;
    for (let z = 830.25; z < 970; z += 0.5) {
      for (let x = 830.25; x < 970; x += 0.5) {
        if (!onVolcanoWall(x, z)) continue;
        wall++;
        if (!blocked(x, z)) open.push(`${x}, ${z}`);
      }
    }
    expect(wall).toBeGreaterThan(15_000);
    expect(open).toEqual([]);
    const there: string[] = [];
    for (let sz = 5; sz < 9; sz++) {
      for (let sx = 5; sx < 9; sx++) {
        for (const [kind, list] of sectorInstances({ heights, collision: grid }, sx, sz)) {
          for (let i = 0; i < list.length; i += 6) {
            const [x, z] = [list[i] as number, list[i + 2] as number];
            if (onVolcanoWall(x, z)) there.push(`${kind} ${x.toFixed(1)}, ${z.toFixed(1)}`);
          }
        }
      }
    }
    expect(SECTOR_M * 5).toBeLessThan(836);
    expect(SECTOR_M * 9).toBeGreaterThan(964);
    expect(there).toEqual([]);
  });

  it('nobody walks through camps, ruins, fences and statues', () => {
    const open: string[] = [];
    let checked = 0;
    scene.props.forEach((prop, index) => {
      if (prop.z >= OLD_LAND_M || (prop.x < 256 && prop.z < 256) || PASSABLE.has(prop.model))
        return;
      let solid = 0;
      let through = 0;
      const cos = Math.cos(prop.rot);
      const sin = Math.sin(prop.rot);
      for (const { geometry } of propPrimitives(prop, index)) {
        geometry.computeBoundingBox();
        const box = geometry.boundingBox;
        // Only what stands between knee and head.
        if (box && box.max.y > KNEE_M && box.min.y < HEAD_M) {
          for (let x = box.min.x + 0.15; x < box.max.x; x += 0.4) {
            for (let z = box.min.z + 0.15; z < box.max.z; z += 0.4) {
              solid++;
              if (!solidNear(prop.x + x * cos + z * sin, prop.z - x * sin + z * cos)) through++;
            }
          }
        }
        geometry.dispose();
      }
      if (solid < 4) return;
      checked++;
      if (through / solid > 0.4)
        // ropes, pegs and props of the palisade reach out
        open.push(`${prop.model} ${prop.x}, ${prop.z}: ${through} of ${solid}`);
    });
    expect(checked).toBeGreaterThan(40);
    expect(open, open.join(' | ')).toEqual([]);
  });
});
