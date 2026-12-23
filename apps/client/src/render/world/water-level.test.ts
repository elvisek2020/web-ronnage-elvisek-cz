/**
 * M4.17 (docs/milestones/M4.17.md §2 W6): the water of the old land on the REAL map (`content/dist`): one even
 * lake, no steps in a river, no water above its bank, fords under the same surface with stones on them.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { ZoneScene } from '@ronnage/content-schema';
import { collisionGridFromRuns } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { fordSlabs } from './ford-slabs';
import { createTerrainHeights, type TerrainHeights } from './terrain-heights';

const BUNDLE_URL = new URL('../../../../../content/dist/content.bundle.json', import.meta.url);
/** The old land ends here (the coast has its own tests). */
const OLD_ROWS = 1000;

interface BundleMap extends ZoneScene {
  nav: { cols: number; rows: number; cell_size_m: number; blocked_runs: number[] };
}

describe.skipIf(!existsSync(BUNDLE_URL))('water of the old land (M4.17)', () => {
  let heights: TerrainHeights;
  let scene: ZoneScene;
  beforeAll(() => {
    const bundle = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as {
      maps: Record<string, BundleMap>;
    };
    const { nav, ...rest } = bundle.maps['map.greenhollow']!;
    scene = rest;
    const collision = collisionGridFromRuns(nav.cols, nav.rows, nav.cell_size_m, nav.blocked_runs);
    heights = createTerrainHeights(scene, undefined, { collision });
  });

  it('lies level in Lesklé jezero, up to the shore', () => {
    const levels: number[] = [];
    for (let z = 392; z <= 520; z++) {
      for (let x = 440; x <= 620; x++) {
        // Without the mouths, where the rivers come down to it.
        const level = heights.waterLevelAt(x + 0.5, z + 0.5);
        if (Math.hypot((x - 528) / 90, (z - 456) / 62) < 1 && Number.isFinite(level))
          levels.push(level);
      }
    }
    expect(levels.length).toBeGreaterThan(10_000);
    levels.sort((a, b) => a - b);
    expect((levels.at(-1) as number) - (levels[0] as number)).toBeLessThanOrEqual(0.06);
    // The few cells at the islet aside it is one plane.
    const middle = levels[levels.length >> 1] as number;
    expect(levels.filter((y) => Math.abs(y - middle) > 0.02).length).toBeLessThanOrEqual(12);
  });

  it('has no step between neighbours and never stands above its bank', () => {
    const { cols, cells, palette } = heights.ground;
    const { water } = heights;
    const dry = new Set(
      ['water', 'ford', 'bridge', 'boardwalk'].map((t) => palette.indexOf(t as never)),
    );
    let steps = 0;
    let above = 0;
    for (let row = 1; row < OLD_ROWS; row++) {
      for (let col = 1; col < cols - 1; col++) {
        const i = row * cols + col;
        const level = water[i] as number;
        if (Number.isNaN(level)) continue;
        for (const j of [i + 1, i + cols])
          if (Math.abs((water[j] as number) - level) > 0.2) steps++;
        for (const [c, r] of [
          [col + 1, row],
          [col - 1, row],
          [col, row + 1],
          [col, row - 1],
        ] as const) {
          if (dry.has(cells[r * cols + c] as number)) continue;
          if (level > heights.rawFieldAt(c + 0.5, r + 0.5) + 0.05) {
            above++;
            break;
          }
        }
      }
    }
    expect(steps).toBeLessThanOrEqual(50); // 4 654 in release 20261223.1230
    expect(above).toBeLessThanOrEqual(100); // 6 329
  });

  it('runs on under every bridge and pier as one surface (M4.17)', () => {
    const { ground, covered, water } = heights;
    const { cols, cells, palette } = ground;
    const wet = (i: number) => palette[cells[i] as number] === 'water' || covered?.[i] === 1;
    const decks = scene.props.filter(
      (prop) =>
        prop.model === 'bridge' ||
        (prop.model === 'dock' && (prop.depth ?? 0) > 20 && prop.z < OLD_ROWS),
    );
    expect(decks.length).toBeGreaterThanOrEqual(7);
    for (const deck of decks) {
      const name = `${deck.model} at ${deck.x}, ${deck.z}`;
      const start = Math.floor(deck.z) * cols + Math.floor(deck.x);
      expect(covered?.[start], name).toBe(1);
      // Everything under the deck and the water on both sides hang together, on one level.
      const seen = new Set([start]);
      const queue = [start];
      for (const i of queue) {
        for (const j of [i + 1, i - 1, i + cols, i - cols]) {
          const far = Math.hypot((j % cols) - deck.x, Math.floor(j / cols) - deck.z) > 12;
          if (far || seen.has(j) || !wet(j)) continue;
          expect(Math.abs((water[j] as number) - (water[i] as number)), name).toBeLessThan(0.2);
          seen.add(j);
          queue.push(j);
        }
      }
      const [ax, az] = [Math.sin(deck.rot), Math.cos(deck.rot)];
      const across = deck.model === 'bridge' ? [ax, az] : [Math.cos(deck.rot), -Math.sin(deck.rot)];
      const side = (s: number) =>
        [...seen].filter((i) => {
          const u =
            ((i % cols) + 0.5 - deck.x) * (across[0] as number) +
            (Math.floor(i / cols) + 0.5 - deck.z) * (across[1] as number);
          return u * s > 4 && covered?.[i] !== 1;
        }).length;
      expect(side(1), name).toBeGreaterThan(5);
      expect(side(-1), name).toBeGreaterThan(5);
      // One walks on the deck, over the water.
      expect(heights.surfaceAt(deck.x, deck.z), name).toBeGreaterThan(water[start] as number);
      expect(heights.surfaceAt(deck.x, deck.z), name).toBeCloseTo(
        heights.rawFieldAt(deck.x, deck.z),
        2,
      );
      expect(heights.groundAt(deck.x, deck.z), name).toBeLessThan((water[start] as number) - 0.05);
    }
  });

  it('leads from the shore to the stag islet and over the Mlžná on stones', () => {
    const slabs = fordSlabs(heights);
    const way = (points: readonly (readonly [number, number])[]) => {
      let worst = 0;
      for (let k = 1; k < points.length; k++) {
        const [ax, az] = points[k - 1] as readonly [number, number];
        const [bx, bz] = points[k] as readonly [number, number];
        const n = Math.ceil(Math.hypot(bx - ax, bz - az));
        for (let s = 0; s <= n; s++) {
          const x = ax + ((bx - ax) * s) / n;
          const z = az + ((bz - az) * s) / n;
          if (heights.groundTypeAt(x, z) !== 'ford') continue;
          worst = Math.max(
            worst,
            Math.min(...slabs.map((slab) => Math.hypot(slab.x - x, slab.z - z) - slab.radius)),
          );
        }
      }
      return worst;
    };
    // Nowhere a gap one could not step over.
    expect(
      way([
        [604, 406],
        [596, 412],
        [584, 421],
        [572, 430],
        [559, 441.5],
        [548, 451],
      ]),
    ).toBeLessThan(1.1);
    expect(
      way([
        [122, 721],
        [118, 740],
      ]),
    ).toBeLessThan(1.1);
  });
});
