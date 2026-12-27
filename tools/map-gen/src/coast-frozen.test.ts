/**
 * P1 (docs/milestones/T1.md §7.1): the coast is frozen like the old land (./north-frozen.test.ts), z 1024 to 1536 m. Until P1 only the
 * north had a hash. When a merged milestone changes the coast on purpose, regenerate `COAST_SHA256` in the same commit and say here
 * what changed and why.
 */
import { createHash } from 'node:crypto';
import { GROUND_TYPES } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  COLS,
  DEFAULT_SEED,
  generateGreenhollow,
  HEIGHT_SAMPLES,
  ROWS,
  type GeneratedMap,
} from './index';
import { beforeTide } from './solid-testing';
import { southShape } from './south-shape';

const OLD_DEPTH_M = 1536;
const CELLS = COLS * OLD_DEPTH_M * 2;

/**
 * SHA-256 of the coast: ground, biome and collision of z 1024–1536 m, height samples of its rows. P1 made 1.5 ha of open sea between z 1415 and
 * 1536 the first shoals of Odlivové mělčiny, their blocks of 8 m belong to the biome `tide_flats`, and twelve cells of the beach closed under
 * the first link of the chain. The first test below says that this is all.
 */
const COAST_SHA256 = {
  ground: '61df2fa4b5738017cdbdc6550c9479c096f9071cff779fa418f2ad3c0057466f',
  biome: 'bfee93c0b078db8efa813710319b0e2753830e02db0f268363d126c56810c28d',
  blocked: 'dd66f2cfcdd1d2e18e6a0f2ce2d7c96f19abf6f3fce2245546621041abfea4ec',
  heights: 'a660e5159297fd639ed4552e300c2de606e779f564d63629c1d5de5d92322bb4',
} as const;

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const at = (index: number) => ({
  x: ((index % COLS) + 0.5) / 2,
  z: (Math.floor(index / COLS) + 0.5) / 2,
});

let generated: GeneratedMap;
beforeAll(() => {
  generated = generateGreenhollow();
});

describe('the coast of before P1', () => {
  it('keeps every cell of land: only open sea became shoal, and the first link stands on the beach', () => {
    const { canvas, south } = generated;
    // `beforeTide` is held to release 20261226.1030 by ./rim-hills.test.ts.
    const before = beforeTide(generated);
    const count = { shoal: 0, underLink: 0 };
    const wrong: string[] = [];
    for (let index = 0; index < CELLS; index++) {
      const same =
        canvas.ground[index] === before.ground[index] &&
        canvas.blocked[index] === before.blocked[index];
      if (same) continue;
      const { x, z } = at(index);
      if (GROUND_TYPES[before.ground[index] as number] === 'water') count.shoal++;
      else if (canvas.blocked[index] && Math.hypot(x - 258, z - 1444) < 2) count.underLink++;
      else wrong.push(`${x},${z}`);
    }
    expect(wrong).toEqual([]);
    expect(count.underLink).toBeLessThanOrEqual(12);
    expect(count.shoal / 4).toBeGreaterThan(14_000); // m²
    expect(count.shoal / 4).toBeLessThan(16_000);
    // No height of the land moved, and the bed of the sea only rose, but by a hand where the gully under the beach begins.
    const shape = southShape(DEFAULT_SEED);
    let moved = 0;
    for (let k = 0; k < before.samples.length; k++) {
      const change = (south.field.samples[k] as number) - (before.samples[k] as number);
      if (change < -10)
        wrong.push(`sample ${k % HEIGHT_SAMPLES}, ${Math.floor(k / HEIGHT_SAMPLES)}`);
      if (change === 0) continue;
      moved++;
      const [sx, sz] = [(k % HEIGHT_SAMPLES) * 4, Math.floor(k / HEIGHT_SAMPLES) * 4];
      if (shape.coastDistance(sx, sz) >= 0) wrong.push(`land at ${sx}, ${sz}`);
    }
    expect(wrong).toEqual([]);
    expect(moved).toBeGreaterThan(500);
  });

  it('is frozen byte for byte', () => {
    const { canvas, south } = generated;
    const coast = (layer: Uint8Array) => sha256(layer.subarray(COLS * ROWS, CELLS));
    const samples = south.field.samples.subarray(
      HEIGHT_SAMPLES * HEIGHT_SAMPLES,
      HEIGHT_SAMPLES * (OLD_DEPTH_M / 4 + 1),
    );
    const heights = new Uint8Array(samples.length * 2);
    samples.forEach((value, i) => {
      heights[2 * i] = value & 0xff;
      heights[2 * i + 1] = value >>> 8;
    });
    expect({
      ground: coast(canvas.ground),
      biome: coast(canvas.biome),
      blocked: coast(canvas.blocked),
      heights: sha256(heights),
    }).toEqual(COAST_SHA256);
  });
});
