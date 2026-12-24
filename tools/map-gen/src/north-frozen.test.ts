/**
 * M6.3 (docs/milestones/M6.3.md §4.1, gate G2): the old 1024 × 1024 m world is frozen (hash of its arrays). What M6.4
 * changed in it and where: ./join.test.ts.
 *
 * When a merged milestone changes the old map on purpose, regenerate `NORTH_SHA256` in the same
 * commit and say so there.
 */
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { COLS, generateGreenhollow, HEIGHT_SAMPLES, ROWS, type GeneratedMap } from './index';

/**
 * SHA-256 of the north block. M4.17 opened the old land on purpose (docs/milestones/M4.17.md §2, ADR 0060): even
 * waters, slope rule cell by cell, no thickets, rare trunks, open cracks and the camp in the alder wood; biomes
 * unchanged since M6.2. Before: release 20261223.1230 = M4.13 (`fixtures/north-before-m417.json`).
 * M4.18 (docs/milestones/M4.18.md §3, §6): four fords, the ways to Kamenný stůl and Vyhlídka nad úžlabinou, no cracks at
 * the three hearts of the crater, fewer trunks where the new groups of creatures live; heights and biomes unchanged.
 * M6.4 (docs/milestones/M6.4.md §3): no southern rim, Hraniční vrchy and the three pass roads instead; decks of bridges and
 * piers as drawn, the palisade of the camp whole, the stone of Rákosná jih, the new place of Vyhlídka na Hřebeni;
 * south of z ~940 the regions of the coast come up between the old ones (./join-land.ts), so biomes changed too.
 * ADR 0065: the seven totems of the hall of fame north of z 1024 close four cells each, nothing else changed (./totems.test.ts
 * opens them again and gets the hash of release 20261224.0700).
 */
const NORTH_SHA256 = {
  ground: 'ccc2c6ee513f370800b427f7624c3309848f4d7b24f8dacb9039e7fff9e8f3c3',
  biome: '7d2cd75df76e2718df20e5755d5032f68e687eb1f17c766ef8339057ae1be1ad',
  blocked: '09d65d768ac66390bbabbedd470ac01015a74b72a5dfc770c284498ee0cd6d7a',
  heights: '4837a7b2b7d180ec42a1a4eabfceae2515eb3b4144770fa4ab866d5727c4de52',
} as const;

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

let generated: GeneratedMap;
beforeAll(() => {
  generated = generateGreenhollow();
}, 120_000);

describe('M6.3 §4.1: the frozen north', () => {
  it('draws the old block byte for byte', () => {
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

  it('is finished before the coast begins: not one cell and not one height of it changes there (M6.4)', () => {
    const { north, canvas, heights, south } = generated;
    const cells = COLS * ROWS;
    expect(Buffer.compare(north.blocked, canvas.blocked.subarray(0, cells))).toBe(0);
    expect(Buffer.compare(north.ground, canvas.ground.subarray(0, cells))).toBe(0);
    expect(Buffer.compare(north.biome, canvas.biome.subarray(0, cells))).toBe(0);
    expect([...south.field.samples.subarray(0, HEIGHT_SAMPLES * HEIGHT_SAMPLES)]).toEqual([
      ...heights.samples,
    ]);
  });
});
