/**
 * M6.4 (docs/milestones/M6.4.md §3), the join of the old land and the coast: what changed in the old land lies where the join
 * or a repair needs it, nobody who stood on open ground stands in a wall now, and there is neither a wall nor a seam
 * along z 1024. Fixture: collision of the whole zone in release 20261223.2200.
 *
 * Owner: W1.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { BIOMES, GROUND_TYPES } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { nearestOnPolyline } from './canvas';
import { beforeCastle } from './castle-testing';
import {
  ASH_CAMPS,
  BLACK_WATCH,
  BORDER_HILLS,
  borderHillAdd,
  CAMP_STORE,
  COLS,
  DEFAULT_SEED,
  floodFrom,
  generateGreenhollow,
  isTurnedDeck,
  JOIN_Z0,
  PASS_CUT_M,
  PASS_ROADS,
  SLEEPING_ARCH,
  SOUTH_MOB_AREAS,
  SOUTH_Z0,
  WORLD_MOB_AREAS,
  ZONE_ROWS,
  type GeneratedMap,
} from './index';
import { inChangedLand, standingCells } from './solid-testing';

let generated: GeneratedMap;
let before: Uint8Array;
let reached: Uint8Array;
const at = (index: number) => ({
  x: ((index % COLS) + 0.5) / 2,
  z: (Math.floor(index / COLS) + 0.5) / 2,
});
const was = (index: number) => ((before[index >> 3] as number) >> (index & 7)) & 1;

beforeAll(() => {
  generated = generateGreenhollow();
  const { canvas } = generated;
  reached = floodFrom(canvas, canvas.indexAt(60, 140));
  const fixture = JSON.parse(
    readFileSync(resolve(import.meta.dirname, 'fixtures/zone-before-m64.json'), 'utf8'),
  ) as { blocked: string };
  before = inflateSync(Buffer.from(fixture.blocked, 'base64'));
});

const passDistance = (x: number, z: number) =>
  Math.min(...PASS_ROADS.map(({ points }) => nearestOnPolyline(points, x, z).distance));

/** Places repaired or moved by M6.4 north of the hills: centre and reach (m). */
const REPAIRED: readonly (readonly [name: string, x: number, z: number, reach: number])[] = [
  ['palisade of the camp', 830, 756, 8],
  ['stone of Rákosná jih', 463, 600, 36],
  ['Vyhlídka na Hřebeni, new', 813, 375, 34],
  ['Vyhlídka na Hřebeni, old', 906, 311, 24],
  // The group of M4.18 that stood in the way of Olšový průlaz (110, 905): a tree less where it lives now.
  ['foxes beside Olšový průlaz', 104, 905, 20],
  // R2.2: the camps of the Popeláři in clearings of their own, and the arch at the foot of Černá Hláska.
  ...ASH_CAMPS.map(({ id, fire }) => [`camp ${id}`, fire.x, fire.z, 20] as const),
  // The boars of the south-eastern meadows moved 18 m away from Ignác: trees grow where they lived, fewer where they live.
  ['boars at the lake, new', 653, 608, 18],
  ['boars at the lake, old', 671, 611, 18],
  ['arch of Černá Hláska', SLEEPING_ARCH.at.x, SLEEPING_ARCH.at.z, 11],
  // R2.4: the open top of Černá Hláska, and the herd that lived too close to its rim.
  ['top of Černá Hláska', BLACK_WATCH.x, BLACK_WATCH.z, 21],
  ['herd under Černá Hláska, old', 782, 614, 18],
  // R2.3: the wagons at the west gate of the camp U Hlásky.
  ...CAMP_STORE.map(({ x, z }) => ['store', x, z, 2] as const),
];

describe('M6.4: the old land', () => {
  it(`north of z ${JOIN_Z0} changes only at the pass roads, the decks and the repaired places`, () => {
    const { world, valleyProps, totems } = generated;
    const { canvas } = beforeCastle(generated); // H1: ./castle.test.ts holds what came with the castle
    const decks = [...valleyProps, ...world.props].filter(isTurnedDeck);
    const elsewhere: string[] = [];
    for (let index = 0; index < JOIN_Z0 * 2 * COLS; index++) {
      if (canvas.blocked[index] === was(index)) continue;
      const { x, z } = at(index);
      // The hills round the valley and the bays of the mountains: ./rim-hills.test.ts holds them to the later release.
      if (inChangedLand(x, z)) continue;
      if (passDistance(x, z) <= PASS_CUT_M) continue;
      if (REPAIRED.some(([, px, pz, reach]) => Math.hypot(px - x, pz - z) <= reach)) continue;
      if (decks.some((deck) => Math.hypot(deck.x - x, deck.z - z) <= (deck.width ?? 0) / 2 + 12))
        continue;
      // ADR 0065: the four cells under a totem of the hall of fame.
      if (totems.some((totem) => Math.max(Math.abs(totem.x - x), Math.abs(totem.z - z)) < 0.5))
        continue;
      elsewhere.push(`${x},${z}`);
    }
    expect(elsewhere.slice(0, 12)).toEqual([]);
  });
});

describe('M6.4: the border of the regions', () => {
  const COAST = new Set(['salt_flats', 'harbor_vale', 'crow_cliffs']);
  /** Per block of 8 m from west to east: z where the coast begins (its first block from the north). */
  const line = () => {
    const { canvas } = generated;
    return Array.from({ length: 128 }, (_, c) => {
      for (let z = 900; z < 1200; z += 8) {
        if (COAST.has(BIOMES[canvas.biome[canvas.indexAt(c * 8 + 4, z)] as number] as string))
          return z - 4;
      }
      return Infinity;
    });
  };

  it('follows no line: tongues of one region reach far into the other', () => {
    const edge = line();
    expect(Math.max(...edge) - Math.min(...edge)).toBeGreaterThanOrEqual(120);
    for (let from = 0; from < edge.length; from++) {
      let level = from;
      while (level < edge.length && edge[level] === edge[from]) level++;
      expect((level - from) * 8, `level from x ${from * 8}`).toBeLessThanOrEqual(40);
      // Nowhere 200 m of width inside a band of 30 m.
      const width = edge.slice(from, from + 25);
      if (width.length < 25) continue;
      expect(Math.max(...width) - Math.min(...width), `x ${from * 8}`).toBeGreaterThan(30);
    }
  });

  it('goes round the places where creatures live', () => {
    const { canvas } = generated;
    const biomeAt = (x: number, z: number) =>
      BIOMES[canvas.biome[canvas.indexAt(x, z)] as number] as string;
    for (const { name, area } of [...WORLD_MOB_AREAS, ...SOUTH_MOB_AREAS]) {
      if (area.z1 < 900 || area.z0 > 1160) continue;
      const own = name.replace(/_(\d+|boss|watch)$/, '');
      const home = BIOMES.includes(own as never)
        ? own
        : biomeAt((area.x0 + area.x1) / 2, (area.z0 + area.z1) / 2);
      let all = 0;
      let inside = 0;
      canvas.forRect(area, (_, x, z) => {
        all++;
        if (biomeAt(x, z) === home) inside++;
      });
      expect(inside / all, name).toBeGreaterThan(0.85);
    }
  });
});

describe('M6.4: Hraniční vrchy', () => {
  it('open the wall: many ways lead over z 1024, and hardly anybody stands in rock now', () => {
    const { canvas } = generated;
    const row = SOUTH_Z0 * 2;
    let open = 0;
    let ways = 0;
    for (let col = 0; col < COLS; col++) {
      const free = reached[row * COLS + col] === 1;
      if (free) open += 0.5;
      if (free && reached[row * COLS + col - 1] !== 1) ways++;
    }
    expect(open).toBeGreaterThan(700); // 28 m in release 20261223.2200
    expect(ways).toBeGreaterThanOrEqual(6);
    // Whoever saved on ground a hill took stands within 25 m of open ground.
    let closed = 0;
    let far = 0;
    for (let index = 0; index < COLS * ZONE_ROWS; index++) {
      if (was(index) || !canvas.blocked[index]) continue;
      const { x, z } = at(index);
      if (borderHillAdd(x, z, DEFAULT_SEED) === 0) continue;
      closed++;
      let near = false;
      for (let r = 2; r <= 25 && !near; r += 2) {
        for (let k = 0; k < 16 && !near; k++) {
          const to = canvas.indexAt(
            x + r * Math.cos((k * Math.PI) / 8),
            z + r * Math.sin((k * Math.PI) / 8),
          );
          near = to >= 0 && reached[to] === 1;
        }
      }
      if (!near) far++;
    }
    expect(closed / 4).toBeLessThan(6500); // m²
    expect(far).toBe(0);
  });

  it('closes no cell on one side of z 1024 alone, unless one sees why', () => {
    const { canvas, world, south } = generated;
    const stands = standingCells(
      canvas,
      [...world.scatter, ...south.scatter],
      [...world.props, ...south.props],
    );
    const nothing: number[] = [];
    let pairs = 0;
    for (let col = 1; col < COLS - 1; col++) {
      const north = (SOUTH_Z0 * 2 - 1) * COLS + col;
      const south = north + COLS;
      if (canvas.blocked[north] === canvas.blocked[south]) continue;
      pairs++;
      const closed = canvas.blocked[north] ? north : south;
      const seen = [0, 1, -1, COLS, -COLS].some((step) =>
        ['rock', 'water'].includes(GROUND_TYPES[canvas.ground[closed + step] as number] as string),
      );
      if (!seen && !stands[closed]) nothing.push(at(closed).x);
    }
    expect(pairs).toBeGreaterThan(20);
    // 40 cells of gentle ash at x 772–792 before: a pocket the old half closed, though the coast leads into it.
    expect(nothing).toEqual([]);
    for (const x of [773, 777, 781, 785, 790]) {
      expect(reached[canvas.indexAt(x, 1023.75)], `x ${x}`).toBe(1);
    }
  });

  it('can be climbed: from the crest of every hill one walks down its back', () => {
    const { canvas } = generated;
    for (const { name, crest, height } of BORDER_HILLS) {
      if (height < 6) continue; // dunes and knolls are open all over
      let open = false;
      for (const point of crest) {
        canvas.forCircle(point.x, point.z, 16, (index) => {
          const { x, z } = at(index);
          if (reached[index] && borderHillAdd(x, z, DEFAULT_SEED) > height * 0.6) open = true;
        });
      }
      expect(open, name).toBe(true);
    }
  });

  it('are no wall from above: no straight line of rock crosses the join', () => {
    // On no line across the whole zone between the old land and the fields is more than a third closed.
    const { canvas } = generated;
    for (let z = 980; z <= 1100; z += 4) {
      let closed = 0;
      let cells = 0;
      for (let x = 40.25; x < 984; x += 0.5) {
        cells++;
        if (canvas.blocked[canvas.indexAt(x, z + 0.25)]) closed++;
      }
      expect(closed / cells, `z ${z}`).toBeLessThan(0.34);
    }
  });

  it('have no seam: the land south of z 1024 goes on where the old land ends', () => {
    const { field } = generated.south;
    const j = SOUTH_Z0 / 4;
    for (let i = 12; i < field.cols - 12; i++) {
      const north = field.get(i, j - 1) - field.get(i, j - 2);
      const over = field.get(i, j + 1) - field.get(i, j);
      const south = field.get(i, j + 2) - field.get(i, j + 1);
      // The step over the line is no odd one out between its neighbours.
      const usual = Math.max(
        Math.abs(north),
        Math.abs(south),
        Math.abs(field.get(i, j) - field.get(i, j - 1)),
      );
      expect(Math.abs(over), `x ${i * 4}`).toBeLessThanOrEqual(usual * 1.6 + 1.2);
    }
  });
});
