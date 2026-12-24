/**
 * M6.3 (docs/milestones/M6.3.md §4.1, gate G2): the old 1024 × 1024 m world is frozen. The old
 * pipeline still draws exactly the map of before the coast (hash of its arrays), and the coast may
 * change it only in the corridor of the open pass, never closing a walkable cell.
 *
 * When a merged milestone changes the old map on purpose, regenerate `NORTH_SHA256` in the same
 * commit and say so there.
 */
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  COLS,
  corridorDistance,
  generateGreenhollow,
  HEIGHT_SAMPLES,
  PASS_CORRIDOR_M,
  PASS_HEIGHT_Z0,
  ROWS,
  type GeneratedMap,
} from './index';

/**
 * SHA-256 of the north block. M4.17 opened the old land on purpose (docs/milestones/M4.17.md §2, ADR 0060): even
 * waters, slope rule cell by cell, no thickets, rare trunks, open cracks and the camp in the alder wood; biomes
 * unchanged since M6.2. Before: release 20261223.1230 = M4.13 (`fixtures/north-before-m417.json`).
 * M4.18 (docs/milestones/M4.18.md §3, §6): four fords, the ways to Kamenný stůl and Vyhlídka nad úžlabinou, no cracks at
 * the three hearts of the crater, fewer trunks where the new groups of creatures live; heights and biomes unchanged.
 */
const NORTH_SHA256 = {
  ground: 'ce979341a9f3db5a409300e668beef9b14e4830275482b8fd12bf32f800d67bc',
  biome: '541142d03489062c41a22a53f57ba48fc9fe9ee195cb5bf8addd26034ff5389b',
  blocked: '3499703de7110d4833da28d4f4c035a5c3b97c7cd0b96f147604bffaed377d98',
  heights: 'bee6a5e2e94d60bf1b2fd24bc908e5140218753861c7b39543450ea82537918f',
} as const;

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

let generated: GeneratedMap;
beforeAll(() => {
  generated = generateGreenhollow();
}, 120_000);

describe('M6.3 §4.1: the frozen north', () => {
  it('draws the old block byte for byte as before the coast', () => {
    const { north, heights } = generated;
    const samples = new Uint8Array(heights.samples.length * 2);
    heights.samples.forEach((value, i) => {
      samples[2 * i] = value & 0xff;
      samples[2 * i + 1] = value >>> 8;
    });
    expect({
      ground: sha256(north.ground),
      biome: sha256(north.biome),
      blocked: sha256(north.blocked),
      heights: sha256(samples),
    }).toEqual(NORTH_SHA256);
  });

  it('changes it only in the corridor of the pass and never closes a cell', () => {
    const { north, canvas } = generated;
    const bad: string[] = [];
    let opened = 0;
    for (let index = 0; index < COLS * ROWS; index++) {
      const closed = north.blocked[index] === 0 && canvas.blocked[index] !== 0;
      const changed =
        north.blocked[index] !== canvas.blocked[index] ||
        north.ground[index] !== canvas.ground[index] ||
        north.biome[index] !== canvas.biome[index];
      if (!changed) continue;
      const x = ((index % COLS) + 0.5) * 0.5;
      const z = (Math.floor(index / COLS) + 0.5) * 0.5;
      if (closed) bad.push(`closed (${x}, ${z})`);
      if (corridorDistance(x, z) > PASS_CORRIDOR_M) bad.push(`outside the corridor (${x}, ${z})`);
      if (north.blocked[index] !== canvas.blocked[index]) opened++;
    }
    expect(bad.slice(0, 10)).toEqual([]);
    expect(opened).toBeGreaterThan(100); // the pass is open
  });

  it('only lowers heights, only in the corridor and south of the rim foot', () => {
    const { heights, south } = generated;
    for (let j = 0; j < HEIGHT_SAMPLES; j++) {
      for (let i = 0; i < HEIGHT_SAMPLES; i++) {
        const before = heights.samples[j * HEIGHT_SAMPLES + i] as number;
        const after = south.field.samples[j * HEIGHT_SAMPLES + i] as number;
        if (before === after) continue;
        const where = `sample (${i * 4}, ${j * 4})`;
        expect(after, where).toBeLessThan(before);
        expect(j * 4, where).toBeGreaterThanOrEqual(PASS_HEIGHT_Z0);
        expect(corridorDistance(i * 4, j * 4), where).toBeLessThanOrEqual(PASS_CORRIDOR_M + 4);
      }
    }
  });
});
