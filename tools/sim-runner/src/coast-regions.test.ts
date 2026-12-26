/**
 * M6.4 (docs/milestones/M6.4.md §8.2): the creatures of Slaniska and Vraní útesy on the real map, populated through the real
 * GAME_MODULES. The rules of M4.18: company nearly everywhere, groups of six to eight with room between them, nobody
 * aggressive beside a road, a town, a stone or a person. The meadows of Kotvín stay in ./density.test.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, Zone } from '@ronnage/content-schema';
import {
  GAME_MODULES,
  hasLineOfSight,
  Mob,
  navGridFor,
  SPAWN_COMMANDS,
  type PopulatePayload,
} from '@ronnage/sim';
import { createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { cellIndexAt, reachableFrom, scenarioGrid, type ScenarioGrid } from './nav';

const ZONE_ID = 'zone.greenhollow';
const SEEDS = [1, 2, 3, 4, 5];
const REGIONS = ['salt_flats', 'crow_cliffs'] as const;
type Region = (typeof REGIONS)[number];

/** How far one looks for company, and the share of the open ground without any (m). */
const COMPANY_M = 32;
const COMPANY_STEP_M = 8;
const MAX_LONELY_SHARE = 0.18;
/** A place holds this many creatures (mob areas are bigger, hold more and are spread out). */
const GROUP_SIZE = { min: 5, max: 8 };
/** Edges of two round groups with hunters: one is pulled without the other (m). */
const GROUP_GAP_M = 10;
/** Homes of hunters keep off roads, people, stones and towns (m). */
const HUNTER_CLEARANCE_M = { road: 16, person: 25, stone: 25, town: 25, respawn: 25, quest: 10 };
const ROADS = ['dirt', 'cobble', 'bridge', 'boardwalk'];
/** Room for a fight around a creature: rays of this length, the free share of them. */
const OPEN_M = 10;
const OPEN_RAYS = 16;
const OPEN_MIN_SHARE = 0.2;
/**
 * Share of the homes that may lie tighter: a home is drawn at random, and between two trunks there is always a spot. In 25 seeds
 * of release 20261226.1030 it were 5 of 10 950 on the coast; any change of the land elsewhere draws others.
 */
const OPEN_MAX_TIGHT = 0.002;
const OPEN_MIN_MEAN = 0.65;
/** Bouřný tur: nothing stands in this circle around the middle of his place (m). */
const BOSS_ROOM_M = 18;

interface Home {
  mob: string;
  x: number;
  z: number;
}

let content: ContentBundle;
let zone: Zone;
let grid: ScenarioGrid;
let reached: Uint8Array;
/** Homes per seed. */
let homes: Home[][];
/** Cells of roads, one flag per cell of the grid. */
let road: Uint8Array;

beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  zone = content.zones[ZONE_ID]!;
  grid = scenarioGrid(content, ZONE_ID);
  reached = reachableFrom(grid, zone.spawn_point.x, zone.spawn_point.z);
  homes = SEEDS.map((seed) => {
    const sim = createTestSimulation({ modules: GAME_MODULES, seed, content });
    const payload = { zoneId: ZONE_ID } satisfies PopulatePayload;
    sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload });
    sim.step();
    return sim.world.query(Mob).map((entity) => {
      const { templateId, homeX, homeZ } = sim.world.require(entity, Mob);
      return { mob: templateId, x: homeX, z: homeZ };
    });
  });
  road = roadCells();
}, 900_000);

function roadCells(): Uint8Array {
  const { ground } = content.maps[zone.map!]!;
  const isRoad = ground.palette.map((name) => ROADS.includes(name));
  const cells = new Uint8Array(ground.cols * ground.rows);
  let at = 0;
  for (let i = 0; i < ground.runs.length; i += 2) {
    const count = ground.runs[i]!;
    if (isRoad[ground.runs[i + 1]!]) cells.fill(1, at, at + count);
    at += count;
  }
  return cells;
}

const rectOf = (id: string) => zone.areas.find((area) => area.id === id)!.rect;
/** Distance from a rectangle (0 inside). */
const outside = (r: ReturnType<typeof rectOf>, p: { x: number; z: number }) =>
  Math.hypot(
    Math.max(r.x - p.x, 0, p.x - r.x - r.width),
    Math.max(r.z - p.z, 0, p.z - r.z - r.depth),
  );
const inRegion = (region: Region, p: { x: number; z: number }) => outside(rectOf(region), p) === 0;
const away = (a: { x: number; z: number }, b: { x: number; z: number }) =>
  Math.hypot(a.x - b.x, a.z - b.z);
const at = (p: { x: number; z: number }) => `(${p.x.toFixed(0)}, ${p.z.toFixed(0)})`;
const hunts = (mob: string) => content.mobs[mob]!.ai.type === 'aggressive';

/** Middle of the place of a spawn row. */
function middleOf(spawn: Zone['spawns'][number]): { x: number; z: number } {
  if ('center' in spawn) return spawn.center;
  const area = content.maps[zone.map!]!.areas.find(({ name }) => name === spawn.area)!;
  return { x: area.x + area.width / 2, z: area.z + area.depth / 2 };
}
const rowsOf = (region: Region) =>
  zone.spawns.filter((spawn) => inRegion(region, middleOf(spawn)) && !isMeadow(spawn));
/** Rows of the meadows whose circle touches the border belong to `harbor_vale`. */
/** Kinds of the ash country that live on its tongue over the hills as well. */
const ALSO_NORTH = new Set(['mob.ash_crawler', 'mob.cinder_beetle']);
const isMeadow = (spawn: Zone['spawns'][number]) =>
  middleOf(spawn).x > 326 && middleOf(spawn).x < 750;

describe('the two regions beside Kotvín (M6.4)', () => {
  it.each([
    ['salt_flats', 120, 14, 17],
    ['crow_cliffs', 110, 17, 20],
  ] as const)('%s: at least %i creatures of levels %i to %i', (region, count, min, max) => {
    const { level_range: range } = zone.areas.find(({ id }) => id === region)!;
    expect(range!.min).toBe(min);
    const rows = rowsOf(region);
    expect(rows.reduce((sum, row) => sum + row.count, 0)).toBeGreaterThanOrEqual(count);
    for (const { mob, rare } of rows) {
      for (const id of rare ? [mob, rare.mob] : [mob]) {
        const { level } = content.mobs[id]!;
        expect(level >= min && level <= max, id).toBe(true);
      }
    }
  });

  it('nobody of the regions is lost: everybody lives on ground one can reach, inside its region', () => {
    for (const region of REGIONS) {
      // The rare guest may take a slot from the first moment on.
      const rows = rowsOf(region).filter(({ mob }) => !ALSO_NORTH.has(mob));
      const kinds = new Set<string>(rows.flatMap(({ mob, rare }) => [mob, rare?.mob ?? mob]));
      const wanted = rows.reduce((sum, row) => sum + row.count, 0);
      for (const list of homes) {
        const own = list.filter((home) => kinds.has(home.mob));
        expect(own.filter((home) => !inRegion(region, home)).map((h) => h.mob + at(h))).toEqual([]);
        expect(own.filter((h) => reached[cellIndexAt(grid, h.x, h.z)] !== 1)).toEqual([]);
        expect(own).toHaveLength(wanted);
      }
    }
  });

  it.each(REGIONS)('%s: hardly any open ground without company', (region) => {
    const rect = rectOf(region);
    const towns = zone.areas.filter(({ kind }) => kind === 'town');
    const lonely: { x: number; z: number }[] = [];
    let all = 0;
    for (let z = rect.z + COMPANY_STEP_M / 2; z < rect.z + rect.depth; z += COMPANY_STEP_M) {
      for (let x = rect.x + COMPANY_STEP_M / 2; x < rect.x + rect.width; x += COMPANY_STEP_M) {
        if (reached[cellIndexAt(grid, x, z)] !== 1) continue;
        if (towns.some((town) => outside(town.rect, { x, z }) === 0)) continue;
        all += SEEDS.length;
        for (const list of homes) {
          if (!list.some((home) => away(home, { x, z }) <= COMPANY_M)) lonely.push({ x, z });
        }
      }
    }
    expect(lonely.length / all, lonely.slice(0, 30).map(at).join(' ')).toBeLessThanOrEqual(
      MAX_LONELY_SHARE,
    );
  });

  it('round groups hold five to eight, and those with hunters keep apart', () => {
    const groups = new Map<string, { x: number; z: number; r: number; n: number; hunt: boolean }>();
    for (const spawn of zone.spawns) {
      if (!('center' in spawn)) continue;
      const { x, z } = spawn.center;
      const group = groups.get(`${x}|${z}`) ?? { x, z, r: spawn.radius, n: 0, hunt: false };
      group.n += spawn.count;
      group.hunt ||= hunts(spawn.mob);
      groups.set(`${x}|${z}`, group);
    }
    const own = [...groups.values()].filter((g) => REGIONS.some((id) => inRegion(id, g)));
    expect(own.length).toBeGreaterThanOrEqual(14);
    expect(own.filter(({ n }) => n < GROUP_SIZE.min || n > GROUP_SIZE.max)).toEqual([]);
    for (const a of own.filter(({ hunt }) => hunt)) {
      for (const b of groups.values()) {
        if (a === b || !b.hunt) continue;
        expect(away(a, b) - a.r - b.r, `${at(a)} and ${at(b)}`).toBeGreaterThanOrEqual(GROUP_GAP_M);
      }
    }
  });

  it('no hunter lives beside a road, a town, a stone, a person or a thing of a quest', () => {
    const { ground } = content.maps[zone.map!]!;
    const size = zone.size.width / ground.cols;
    const nearRoad = (h: Home): boolean => {
      const r = HUNTER_CLEARANCE_M.road;
      for (let dz = -r; dz <= r; dz += size) {
        for (let dx = -r; dx <= r; dx += size) {
          const [x, z] = [h.x + dx, h.z + dz];
          if (Math.hypot(dx, dz) > r || x < 0 || z < 0 || x >= zone.size.width) continue;
          if (z >= zone.size.depth) continue;
          if (road[Math.floor(z / size) * ground.cols + Math.floor(x / size)] === 1) return true;
        }
      }
      return false;
    };
    const m = HUNTER_CLEARANCE_M;
    const towns = zone.areas.filter(({ kind }) => kind === 'town');
    const things = (content.quests?.objects ?? []).flatMap(({ points }) => points);
    const broken: string[] = [];
    for (const list of homes) {
      for (const h of list.filter(
        (home) => hunts(home.mob) && REGIONS.some((id) => inRegion(id, home)),
      )) {
        const say = (what: string) => broken.push(`${h.mob} ${at(h)}: ${what}`);
        if (nearRoad(h)) say('road');
        if (towns.some(({ rect }) => outside(rect, h) < m.town)) say('town');
        if (zone.npcs.some((npc) => away(npc, h) < m.person)) say('person');
        if (zone.waystones!.some((stone) => away(stone, h) < m.stone)) say('stone');
        if (zone.respawn_points!.some(({ point }) => away(point, h) < m.respawn)) say('respawn');
        if (things.some((point) => away(point, h) < m.quest)) say('quest');
      }
    }
    expect(broken).toEqual([]);
  });

  it('leaves room to see and to fight around everybody', () => {
    const nav = navGridFor(content, ZONE_ID);
    const free = (h: { x: number; z: number }, length: number) => {
      let open = 0;
      for (let i = 0; i < OPEN_RAYS; i++) {
        const angle = (2 * Math.PI * i) / OPEN_RAYS;
        const to = { x: h.x + length * Math.sin(angle), z: h.z + length * Math.cos(angle) };
        if (hasLineOfSight(nav, h, to)) open++;
      }
      return open / OPEN_RAYS;
    };
    const shares = homes.flatMap((list) =>
      list
        .filter((h) => REGIONS.some((id) => inRegion(id, h)))
        .map((h) => ({ ...h, share: free(h, OPEN_M) })),
    );
    const closed = shares.filter(({ share }) => share < OPEN_MIN_SHARE);
    expect(
      closed.length / shares.length,
      closed.map((h) => `${h.mob} ${at(h)} ${h.share.toFixed(2)}`).join(' | '),
    ).toBeLessThanOrEqual(OPEN_MAX_TIGHT);
    for (const [kind, list] of Map.groupBy(shares, ({ mob }) => mob)) {
      const mean = list.reduce((sum, { share }) => sum + share, 0) / list.length;
      expect(mean, kind).toBeGreaterThan(OPEN_MIN_MEAN);
    }
    const boss = middleOf(zone.spawns.find(({ mob }) => mob === 'mob.storm_aurochs')!);
    expect(free(boss, BOSS_ROOM_M)).toBe(1);
  });
});
