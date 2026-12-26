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
 * R2.2 (docs/milestones/R2.md §14.2): the three camps of the Popeláři, the arch at Černá Hláska, and the boars at the lake 18 m farther
 * west. `ground`: 543 m² of trodden ash around the fires. `blocked`: 397 cells close under tents, fires, goods, windbreaks and the
 * two piers, 40 open where ten trunks went, 4 close under one that grew where the boars had lived; all within 20 m of a fire,
 * 11 m of the arch or 18 m of the two places of the boars (./join.test.ts asks for exactly that). Heights and biomes unchanged.
 * R2.3 (./camp-store.ts): `blocked`: 39 cells close under the wagons and goods at the west gate of the camp U Hlásky; with them open it
 * is the block of R2.2 again (./totems.test.ts). Ground, heights and biomes unchanged.
 */
const NORTH_SHA256 = {
  ground: '26596153ee6ac43eeda3d264fda2aa515536e6e0dff3e3a5500c319fe093bbf4',
  biome: '7d2cd75df76e2718df20e5755d5032f68e687eb1f17c766ef8339057ae1be1ad',
  blocked: 'f6faa0efdad4211d74687d23b39607761e74ea79ffc0eeaeedb1616ecbc87a1b',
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
