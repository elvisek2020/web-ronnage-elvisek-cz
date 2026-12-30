/**
 * M6.3 (docs/milestones/M6.3.md §4.1, gate G2): the old 1024 × 1024 m world is frozen (hash of its arrays). What M6.4
 * changed in it and where: ./join.test.ts.
 *
 * When a merged milestone changes the old map on purpose, regenerate `NORTH_SHA256` in the same
 * commit and say so there.
 */
import { createHash } from 'node:crypto';
import { CASTLE_WAYSTONE } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { COLS, generateGreenhollow, HEIGHT_SAMPLES, ROWS, type GeneratedMap } from './index';
import { putGlenBack } from './ribbon-testing';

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
 * R2.4 (./watch-top.ts, docs/milestones/R2.md §27.2): the top of Černá Hláska. `blocked`: 4 006 cells open within 20.8 m of (746, 600), 4 close under
 * a trunk where the herd at its foot had lived (it moved 14 m, `SCATTER_THIN_CIRCLES`). `ground`: 1 011 m² of ash and paving instead of rock.
 * `heights`: the plateau is even within 21 m, its crags begin over the next 4 m. Biomes unchanged. Everything else cell by cell as before:
 * ./watch-top.test.ts closes the top again and gets the hashes of R2.3.
 * After 20261226.1030 (./rim-hills.ts, ADR 0094): hills instead of the three straight ridges round the valley and before the dark wood, bays
 * in the northern, western and eastern rim, two massifs without corners, the edge of the dark wood in tongues. `ground`, `blocked` and `heights` only inside `CHANGED_LAND`, with
 * 34 000 m² more open ground and none closed but under a few trunks; ./rim-hills.test.ts holds every other cell of the zone to that release. Biomes unchanged.
 * R3 (docs/milestones/R3.md §7.2): `blocked`: four cells close under the old lamp at (733.5, 600.5) on that top; with them open it is the block of
 * 20261226.1700 again (./watch-top.test.ts). Ground, heights and biomes unchanged.
 * After 20261226.1700 (./volcano.ts, docs/maps.md „Sopka“): the owner wanted a volcano around Popelný kotel. `heights` only, within 112 m of
 * (900, 900): the round wall became a breached cone with an apron of ash. Ground, biomes and collision are the old ones to the last
 * cell, because both rules ask the land before it (`HeightResult.walked`); ./volcano.test.ts says what the shape owes to them.
 * H1 (./castle.ts, docs/milestones/H1.md §5): the castle Strážov where a snowy crag stood over Pobořená brána, and the owner let the crag go.
 * `heights`, `ground` and `blocked` change inside `CASTLE_LAND` (x 894–1002, z 488–604), the ground also under the way up to its outer gate;
 * 76 trees and rocks went with the clearing around it and with four herds that moved. Biomes unchanged. Everything else cell by cell as before: ./castle.test.ts
 * takes the castle back and gets the hashes of release 20261228.1200.
 * The same castle, furnished (`CASTLE_FURNITURE`): `blocked` only, inside its rooms and under eight suits of armour before the palace: table, beds, hearths and shelves stop people
 * as everywhere else.
 * After 20261228.2300 (the owner's walk of 29 December 2026, docs/milestones/H1.md §12): `heights`, `ground` and `blocked` inside `CASTLE_LAND` only, which now reaches
 * to x 1012: the moat is deeper and holds water, also round the south-western bastion; its garden lies in the ward behind a low wall; a spur of rock carries a terrace on
 * the northern wall; the strip of meadow that ended between castle and mountain (x 992–1011, z 545–576) is mountain, and three boulders on
 * the level ground before it close the cells under them. The rest is held to the old release by the same
 * test as before (./castle.test.ts, `beforeCastle`).
 * After 20261229.2300 (`CASTLE_WAYSTONE`): `blocked` only, the four cells under the waystone in the court; with them open it is the block of that release again (below).
 * After 20261230.0730 (the owner's report of 30 December 2026): the pool of Bílá stužka lies at the foot of its cliff, where the water lands, and a
 * ford crosses its outlet, because nobody passes behind it any more. `ground`, `blocked` and `heights` inside `RIBBON_LAND` only (x 956–1000, z 440–494):
 * ./ribbon-testing.ts puts the old glen back and every hash of the releases before holds. Biomes unchanged.
 */
const NORTH_SHA256 = {
  ground: '2d4566d6d0c6158632da7dab5d23bfba26ed26032b3cd59858fd266fe74ae907',
  biome: '7d2cd75df76e2718df20e5755d5032f68e687eb1f17c766ef8339057ae1be1ad',
  blocked: '1a4097afdfd6e9823b8ff3b63cda3222c19835def320c28eb55364addcd91a2c',
  heights: '8293739877c21b9b4ab92327e9ea10b1453640886af989ae02ac20f0203dcbd0',
} as const;

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

let generated: GeneratedMap;
beforeAll(() => {
  generated = generateGreenhollow();
});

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

  it('differs from release 20261229.2300 by nothing but the waystone of the castle and the pool of Bílá stužka', () => {
    const { north } = generated;
    const blocked = north.blocked.slice();
    putGlenBack(north, { blocked }, true);
    const { x, z } = CASTLE_WAYSTONE;
    let opened = 0;
    north.forCircle(x, z, 0.6, (index) => {
      opened += blocked[index] as number;
      blocked[index] = 0;
    });
    expect(opened).toBe(4);
    expect(sha256(blocked)).toBe(
      '8105f52a1979ae961c17c0931590bc88eb146f7b2a7a45b8f655322756bd4eb1',
    );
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
