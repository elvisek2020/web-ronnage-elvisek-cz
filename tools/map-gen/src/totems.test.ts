/**
 * The totems of the hall of fame (./totems): one in every settlement of the zone, in sight of the way through it and
 * never in anybody's way. Nothing else of the map knows them.
 */
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { Zone } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { beforeCastle } from './castle-testing';
import { nearestOnPolyline } from './canvas';
import {
  FAME_TOTEMS,
  floodFrom,
  generateGreenhollow,
  KEEP_FREE_POINTS,
  KEEP_FREE_SEGMENTS,
  PATHS,
  ROADS,
  SOUTH_ROADS,
  TRAILS,
  type GeneratedMap,
  type Point,
} from './index';
import { blockedBeforeRimHills, forChangedCells, lampCells } from './solid-testing';
import { solidCells } from './south-solid';

const nearest = (at: Point, points: readonly Point[]) =>
  Math.min(...points.map((point) => Math.hypot(point.x - at.x, point.z - at.z)));

let generated: GeneratedMap;
let zone: Zone;
let quests: Point[];
beforeAll(async () => {
  generated = generateGreenhollow();
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  zone = result.bundle.zones['zone.greenhollow']!;
  quests = result.bundle.quests!.objects.flatMap(({ points }) => points);
});

describe('totems of the hall of fame', () => {
  it('stand in every settlement and nowhere else', () => {
    const towns = zone.areas.filter(({ kind }) => kind === 'town');
    expect(FAME_TOTEMS.map(({ area }) => area).sort()).toEqual(towns.map(({ id }) => id).sort());
    for (const { area, at } of FAME_TOTEMS) {
      const { rect } = towns.find(({ id }) => id === area)!;
      expect(at.x > rect.x && at.x < rect.x + rect.width, area).toBe(true);
      expect(at.z > rect.z && at.z < rect.z + rect.depth, area).toBe(true);
    }
  });

  it('are in nobody’s way: people, stones, respawns, quests, roads, signs and doors', () => {
    expect(quests.length).toBeGreaterThan(50);
    const { valleyProps, world, south } = generated;
    const signs = [...valleyProps, ...world.props, ...south.props].filter(({ model }) =>
      ['signpost', 'lamp_post', 'bench', 'campfire'].includes(model),
    );
    const lines = [...ROADS, ...TRAILS, ...SOUTH_ROADS].map(({ points }) => points);
    for (const { area, at } of FAME_TOTEMS) {
      expect(nearest(at, zone.npcs), `${area}: person`).toBeGreaterThan(3.4);
      expect(nearest(at, zone.waystones ?? []), `${area}: stone`).toBeGreaterThan(5.4);
      expect(
        nearest(
          at,
          (zone.respawn_points ?? []).map(({ point }) => point),
        ),
        `${area}: respawn`,
      ).toBeGreaterThan(4);
      expect(nearest(at, quests), `${area}: quest object`).toBeGreaterThan(8);
      expect(nearest(at, signs), `${area}: sign or lamp`).toBeGreaterThan(2.5);
      expect(nearest(at, KEEP_FREE_POINTS), `${area}: fixed point`).toBeGreaterThan(8);
      for (const line of [...lines, ...PATHS, ...KEEP_FREE_SEGMENTS])
        expect(nearestOnPolyline(line, at.x, at.z).distance, `${area}: road`).toBeGreaterThan(3);
      // Whoever talks to a person stands before it.
      for (const { x, z, face } of zone.npcs)
        expect(
          nearestOnPolyline([{ x, z }, face ?? { x, z }], at.x, at.z).distance,
          `${area}: talk`,
        ).toBeGreaterThan(2);
    }
  });

  it('close four cells each, all of them open and reachable around', () => {
    const { canvas, north, totems } = generated;
    const reached = floodFrom(canvas, canvas.indexAt(60, 140));
    expect(totems).toHaveLength(FAME_TOTEMS.length);
    for (const totem of totems) {
      const cells = solidCells({ canvas }, totem);
      expect(cells).toHaveLength(4);
      for (const index of cells) {
        expect(canvas.blocked[index]).toBe(1);
        if (index < north.blocked.length) expect(north.blocked[index]).toBe(1);
      }
      let around = 0;
      canvas.forCircle(totem.x, totem.z, 1.8, (index) => {
        if (cells.includes(index)) return;
        around += 1;
        expect(reached[index], `${totem.x}, ${totem.z}`).toBe(1);
      });
      expect(around).toBeGreaterThan(30);
    }
  });

  it('change nothing else of the old land: with their cells open it is the one of release 20261224.0700, the camps of R2.2 and the top of R2.4', () => {
    const { canvas, totems, campStore, watchTop } = generated;
    // H1: without the castle, which came after everything else (./castle.test.ts).
    const { north } = beforeCastle(generated);
    const blocked = north.blocked.slice();
    // The wagons of R2.3 (./camp-store) came the same way and are opened with them.
    for (const prop of [...totems, ...campStore])
      for (const index of solidCells({ canvas }, prop))
        if (index < blocked.length) blocked[index] = 0;
    // R3: and the old lamp on the top, the only thing there since (./watch-top.test.ts).
    for (const index of lampCells(north, watchTop)) blocked[index] = 0;
    // The hills round the valley and the bays of the mountains (./rim-hills.test.ts) are taken back.
    const land = blockedBeforeRimHills();
    forChangedCells((index) => {
      blocked[index] = land[index] as number;
    });
    // 827ddaaf… until R2.4 opened the top of Černá Hláska; ./watch-top.test.ts closes it again and gets the land of R2.3.
    // 7065ca17… until R2.2, whose camps and arch changed 441 cells (./north-frozen.test.ts says which).
    expect(createHash('sha256').update(blocked).digest('hex')).toBe(
      '4c0488b898a94f247e601cc56aa1ac364d00e80b6d91b036507eb3b13346c7f0',
    );
  });

  it('have no tree or bush of the scatter beside them', () => {
    const { world, south, totems } = generated;
    for (const totem of totems) {
      const near = [...world.scatter, ...south.scatter].filter(
        (tree) => Math.hypot(tree.x - totem.x, tree.z - totem.z) < 3,
      );
      expect(near).toEqual([]);
    }
  });
});
