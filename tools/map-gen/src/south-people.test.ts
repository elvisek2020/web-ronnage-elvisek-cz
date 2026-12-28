/**
 * M6.3 stage 2: the generator keeps the ground of `SOUTH_NPC_POINTS` and `SOUTH_QUEST_POINTS` free, the
 * content places people and quest objects. Both lists must stay the same, and what M6 and M6.1 placed in
 * the old land must still stand on open ground after the southern rim was opened. T2: the same for the shoals (./tide-plan).
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import { decodeBlockedRuns, type ContentBundle, type ZoneMap } from '@ronnage/content-schema';
import { areaAt } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { SOUTH_MOB_AREAS, SOUTH_SPAWN_CIRCLES } from './south-layout';
import { SOUTH_NPC_POINTS, SOUTH_QUEST_POINTS } from './south-town';
import { KASPAR_HOME, TIDE_QUEST_POINTS, TIDE_SPAWN_CIRCLES, TIDE_STONE_POINTS } from './tide-plan';

const ZONE_ID = 'zone.greenhollow';
const COAST_Z = 1024;

let content: ContentBundle;
let map: ZoneMap;
let blocked: Uint8Array;

beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  content = result.bundle;
  map = content.maps[content.zones[ZONE_ID]!.map!]!;
  blocked = decodeBlockedRuns(map.nav.blocked_runs, map.nav.cols * map.nav.rows);
});

const open = ({ x, z }: { x: number; z: number }) => {
  const { cols, cell_size_m: cell } = map.nav;
  return blocked[Math.floor(z / cell) * cols + Math.floor(x / cell)] === 0;
};

describe('people and quest objects of the coast', () => {
  it('stand where the generator keeps the ground free', () => {
    const all = content.zones[ZONE_ID]!.npcs.filter(({ z }) => z >= COAST_Z);
    // T2: one person may stand elsewhere once a quest is done.
    const people = all.filter(({ when }) => when?.quest_done === undefined);
    expect(all.filter((one) => !people.includes(one)).map(({ npc, x, z }) => [npc, x, z])).toEqual([
      ['npc.sleepless_kaspar', KASPAR_HOME.x, KASPAR_HOME.z],
    ]);
    expect(
      Object.fromEntries(people.map(({ npc, x, z }) => [npc.slice('npc.'.length), { x, z }])),
    ).toEqual(SOUTH_NPC_POINTS);
    const objects = content.quests!.objects.filter(({ points }) => points[0]!.z >= COAST_Z);
    expect(Object.fromEntries(objects.map(({ id, points }) => [id, points]))).toEqual({
      ...SOUTH_QUEST_POINTS,
      ...TIDE_QUEST_POINTS,
      ...TIDE_STONE_POINTS,
    });
  });

  it('mobs live in the areas and circles of the plan', () => {
    const { spawns } = content.zones[ZONE_ID]!;
    const areas = new Set(
      spawns.flatMap((spawn) =>
        'area' in spawn && /^(?:harbor_vale|salt_flats|crow)_/.test(spawn.area) ? [spawn.area] : [],
      ),
    );
    expect([...areas].sort()).toEqual(SOUTH_MOB_AREAS.map(({ name }) => name).sort());
    const circles = spawns.flatMap((spawn) =>
      'center' in spawn && spawn.center.z >= COAST_Z
        ? [{ mob: spawn.mob.slice('mob.'.length), at: spawn.center, radius: spawn.radius }]
        : [],
    );
    expect(circles).toEqual([...SOUTH_SPAWN_CIRCLES, ...TIDE_SPAWN_CIRCLES]);
  });

  it('everybody and everything of the older milestones still stands on open ground', () => {
    const people = content.zones[ZONE_ID]!.npcs.filter(({ z }) => z < COAST_Z);
    expect(people).toHaveLength(38); // 24, Kramářka Salomena (M4.17), five of the watch and three who walk (M6.5), two of chapter 7 (R2.2), Toník (D2), two of the castle (H1)
    expect(people.filter((person) => !open(person)).map(({ npc }) => npc)).toEqual([]);
    const points = content.quests!.objects.flatMap(({ id, points: list }) =>
      list.filter(({ z }) => z < COAST_Z).map((point) => ({ id, ...point })),
    );
    expect(points.length).toBeGreaterThan(22);
    // R2.4: the things of Eliáš go into the bowl on the top of Černá Hláska, which is closed itself.
    const closed = points.filter((point) => !open(point));
    expect(closed.map(({ id }) => id)).toEqual(['hlaska_bowl']);
  });

  it('every place of the coast one can walk to has the name of an area', () => {
    const { cols, rows, cell_size_m: cell } = map.nav;
    const { areas, waystones } = content.zones[ZONE_ID]!;
    const stone = waystones!.find(({ id }) => id === 'kotvin')!;
    const start = Math.floor((stone.z + 3) / cell) * cols + Math.floor((stone.x + 3) / cell);
    expect(blocked[start]).toBe(0);
    const seen = new Uint8Array(cols * rows);
    seen[start] = 1;
    const nameless: string[] = [];
    let coast = 0;
    const queue = [start];
    for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
      const [col, row] = [at % cols, Math.floor(at / cols)];
      const [x, z] = [(col + 0.5) * cell, (row + 0.5) * cell];
      if (z >= COAST_Z) {
        coast += 1;
        if (!areaAt(areas, x, z)) nameless.push(`${x}/${z}`);
      }
      const next = [
        ...(col > 0 ? [at - 1] : []),
        ...(col < cols - 1 ? [at + 1] : []),
        ...(row > 0 ? [at - cols] : []),
        ...(row < rows - 1 ? [at + cols] : []),
      ];
      for (const to of next) {
        if (seen[to] || blocked[to]) continue;
        seen[to] = 1;
        queue.push(to);
      }
    }
    expect(coast).toBeGreaterThan(300_000);
    expect(nameless).toEqual([]);
  });
});
