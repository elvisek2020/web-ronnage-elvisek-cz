/** M6.4: the floor of the dark woods has no ruler-straight edges on the real map. */
import { existsSync, readFileSync } from 'node:fs';
import type { Biome, ZoneScene } from '@ronnage/content-schema';
import { standDensity } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { standFloor } from './stand-floor';

describe('floor of the stands (M6.4)', () => {
  it('is nothing outside the dark woods', () => {
    for (let x = 0; x < 300; x += 7) expect(standFloor(() => 'glades', x, 900)).toBe(0);
  });
  it('runs out softly at the border of a wood and is full in the dense strip', () => {
    const biomeAt = (_x: number, z: number): Biome => (z < 1000 ? 'alder_wood' : 'salt_flats');
    expect(standFloor(biomeAt, 24, 880)).toBeGreaterThan(0.95);
    let before = standFloor(biomeAt, 24, 960);
    for (let z = 961; z < 1030; z++) {
      const here = standFloor(biomeAt, 24, z);
      expect(Math.abs(here - before), `z ${z}`).toBeLessThanOrEqual(0.25);
      before = here;
    }
    expect(before).toBe(0);
  });
});

const BUNDLE_URL = new URL('../../../../../content/dist/content.bundle.json', import.meta.url);

describe.skipIf(!existsSync(BUNDLE_URL))('floor of the stands on the real map (M6.4)', () => {
  let biomeAt: (x: number, z: number) => Biome;
  beforeAll(() => {
    const { maps } = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as {
      maps: Record<string, ZoneScene>;
    };
    const { cols, rows, cell_size_m: size, palette, runs } = maps['map.greenhollow']!.biome!;
    const cells: number[] = [];
    for (let i = 0; i < runs.length; i += 2)
      for (let k = 0; k < runs[i]!; k++) cells.push(runs[i + 1]!);
    expect(cells).toHaveLength(cols * rows);
    biomeAt = (x, z) => {
      const c = Math.min(Math.max(Math.floor(x / size), 0), cols - 1);
      const r = Math.min(Math.max(Math.floor(z / size), 0), rows - 1);
      return palette[cells[r * cols + c]!]!;
    };
  });

  it.each([
    ['Černé olšiny', 0, 770, 420, 1130],
    ['Šerý hvozd', 580, 0, 1000, 300],
  ] as const)('%s: no step over 0.25 between neighbouring metres', (_name, x0, z0, x1, z1) => {
    let hard = 0;
    let wood = 0;
    let worst = 0;
    const row = new Float32Array(x1 - x0 + 1);
    for (let z = z0; z < z1; z++) {
      let west = 0;
      for (let x = x0; x < x1; x++) {
        const here = standFloor(biomeAt, x, z);
        const steps = [
          x > x0 ? Math.abs(here - west) : 0,
          z > z0 ? Math.abs(here - row[x - x0]!) : 0,
        ];
        worst = Math.max(worst, ...steps);
        if (here > 0.5) wood++;
        if (
          x > x0 &&
          Math.abs(standDensity(biomeAt(x, z), x, z) - standDensity(biomeAt(x - 1, z), x - 1, z)) >
            0.5
        )
          hard++;
        west = here;
        row[x - x0] = here;
      }
    }
    expect(worst).toBeLessThanOrEqual(0.25);
    // The trunks still stand by the hard rule, and the woods are still dark.
    expect(hard).toBeGreaterThan(100);
    expect(wood).toBeGreaterThan(8000);
  });
});
