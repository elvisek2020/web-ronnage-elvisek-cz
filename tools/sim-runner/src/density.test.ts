/**
 * Living wilderness (docs/milestones/M4.13.md §3.5): the real content (`checkContent` on `content/`)
 * populated through the real GAME_MODULES with five seeds. Wherever a newcomer leaves Lipovec, along
 * the first roads and in every region there are mobs to see, and nothing aggressive lives near the
 * town. The meadows of Kotvín (M6.3) have their own rules at the end, the regions beside them (M6.4) ./coast-regions.test. Uses the homes of the mobs (where they spawned), so strolling cannot make it flaky.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, Zone } from '@ronnage/content-schema';
import {
  GAME_MODULES,
  hasLineOfSight,
  isDormant,
  Mob,
  navGridFor,
  SPAWN_COMMANDS,
  type PopulatePayload,
  type Simulation,
} from '@ronnage/sim';
import { createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { cellIndexAt, reachableFrom, scenarioGrid, type ScenarioGrid } from './nav';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
const ZONE_ID = 'zone.greenhollow';
const TOWN_AREA = 'town';
const SEEDS = [1, 2, 3, 4, 5];

/** The four sides of the town and the first crossroads. */
const PLACES = {
  'east gate': { x: 104, z: 136 },
  'south wall': { x: 60, z: 178 },
  'west wall': { x: 18, z: 136 },
  'north wall': { x: 60, z: 96 },
  crossroads: { x: 150, z: 136 },
} as const;
const PLACE_RADIUS_M = 30;
const PLACE_MIN_MEAN = 5;
const PLACE_MIN_PER_SEED = 2;
/** Ring around the town rectangle where newcomers stroll. */
const RING_M = 40;
const RING_MIN_MEAN = 35;
/** Roads out of the town (gate → crossroads → road to Lipová brána), sampled every `ROAD_STEP_M`. */
const ROAD = [
  { x: 104, z: 136 },
  { x: 150, z: 136 },
  { x: 240, z: 131 },
];
const ROAD_STEP_M = 10;
const ROAD_RADIUS_M = 25;
/** M6.4: the meadows between the two new regions; a group at their border may stand a few metres outside. South of `end` are the shoals (./shoal-creatures.test). */
const MEADOWS = { from: 318, to: 750, end: 1536, border: 8 };
const inMeadows = ({ x, z }: { x: number; z: number }) =>
  z >= COAST_Z && z < MEADOWS.end && x >= MEADOWS.from && x < MEADOWS.to;
/** World grid: cells with at least a quarter walkable ground, empty = fewer than half a mob. */
const CELL_M = 64;
const CELL_MIN_WALKABLE_SHARE = 0.25;
const CELL_EMPTY_BELOW = 0.5;
const MAX_EMPTY_CELLS = 40;
/** M6.3: the coast. Its region is `COAST_AREA`; the port itself is no hunting ground. */
const COAST_Z = 1024;
const COAST_AREA = 'harbor_vale';
const PORT_AREA = 'kotvin';
const CASTLE_AREA = 'strazov';
const COAST_MOBS = 150 + 24; // M4.18 and the herds of M6.4 on Hraniční vrchy
/** Empty cells of the coast outside the port (pass, roads, lighthouse rock). */
const COAST_MAX_EMPTY_CELLS = 14;
/**
 * Ground a fight needs: rays of this length around a mob; the free share of them per mob and on average
 * per kind. For comparison: 0.54–0.6 in the thick parts of Šerý hvozd, more than enough trees for a fight.
 */
const OPEN_M = 10;
const OPEN_RAYS = 16;
const OPEN_MIN_SHARE = 0.2;
/**
 * Share of the homes that may lie tighter: a home is drawn at random, and between two trunks there is always a spot. In 25 seeds
 * of release 20261226.1030 it were 5 of 10 950 on the coast; any change of the land elsewhere draws others.
 */
const OPEN_MAX_TIGHT = 0.002;
const OPEN_MIN_MEAN = 0.65;
/** M4.18: how far one looks for company, and the share of the ground outside the valley and the towns without any. */
const COMPANY_M = 32;
const COMPANY_STEP_M = 8;
const MAX_LONELY_SHARE = 0.15;
/** M4.18: living mobs of the zone, now at least and before. */
const MIN_MOBS = 1100;
const MOBS_BEFORE = 645;
/** M4.18: two round groups with hunters stay this far apart, edge to edge: one is pulled without the other. */
const GROUP_GAP_M = 10;
/** Without players almost every mob sleeps (M6.2 dormancy, tick budget of §3.5). */
const MIN_DORMANT_SHARE = 0.95;
const SETTLE_TICKS = 50;

interface Home {
  mob: string;
  x: number;
  z: number;
}

let content: ContentBundle;
let zone: Zone;
let grid: ScenarioGrid;
let sims: Simulation[];
/** Homes of the living mobs of the spawn slots (a rare mob in its lair has none), one list per seed. */
let homes: Home[][];
/** T2: who comes with the tide lives there only for a part of it. */
let residents: Zone['spawns'];

function populate(seed: number): Simulation {
  const sim = createTestSimulation({ modules: GAME_MODULES, seed, content });
  sim.enqueue({
    type: SPAWN_COMMANDS.populate,
    actor: null,
    payload: { zoneId: ZONE_ID } satisfies PopulatePayload,
  });
  for (const c of sim.step().commands) expect(c.result, c.command.type).toEqual({ ok: true });
  return sim;
}

beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  zone = content.zones[ZONE_ID] as Zone;
  grid = scenarioGrid(content, ZONE_ID);
  sims = SEEDS.map(populate);
  residents = zone.spawns.filter(({ phase }) => phase === undefined);
  const guests = new Set<string>(
    zone.spawns.filter(({ phase }) => phase !== undefined).map(({ mob }) => mob),
  );
  homes = sims.map((sim) =>
    sim.world.query(Mob).flatMap((entity) => {
      const mob = sim.world.require(entity, Mob);
      return mob.slot < 0 || guests.has(mob.templateId)
        ? []
        : [{ mob: mob.templateId, x: mob.homeX, z: mob.homeZ }];
    }),
  );
});

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

/** Mobs within `radius` of the point, per seed. */
function near(point: { x: number; z: number }, radius: number): number[] {
  return homes.map(
    (list) => list.filter((h) => Math.hypot(h.x - point.x, h.z - point.z) <= radius).length,
  );
}

/** Distance from the town rectangle (0 inside). */
function townDistance(p: { x: number; z: number }): number {
  const town = zone.areas.find((area) => area.id === TOWN_AREA);
  if (!town) throw new Error(`no area ${TOWN_AREA}`);
  const { x, z, width, depth } = town.rect;
  return Math.hypot(Math.max(x - p.x, 0, p.x - x - width), Math.max(z - p.z, 0, p.z - z - depth));
}

const at = (p: { x: number; z: number }) => `(${p.x.toFixed(0)}, ${p.z.toFixed(0)})`;

/** Corners of the 64 m cells with enough walkable ground and (almost) nobody in them. */
function emptyCells(): { x: number; z: number }[] {
  const cols = Math.ceil(zone.size.width / CELL_M);
  const rows = Math.ceil(zone.size.depth / CELL_M);
  const cellOf = (x: number, z: number) => Math.floor(z / CELL_M) * cols + Math.floor(x / CELL_M);
  const reached = reachableFrom(grid, zone.spawn_point.x, zone.spawn_point.z);
  const walkable = new Float64Array(cols * rows);
  const area = grid.cellSize * grid.cellSize;
  for (let row = 0; row < grid.rows; row++) {
    for (let col = 0; col < grid.cols; col++) {
      if (reached[row * grid.cols + col] !== 1) continue;
      const [x, z] = [(col + 0.5) * grid.cellSize, (row + 0.5) * grid.cellSize];
      const cell = cellOf(x, z);
      walkable[cell] = (walkable[cell] as number) + area;
    }
  }
  const mobs = new Float64Array(cols * rows);
  for (const list of homes) {
    for (const h of list) {
      const cell = cellOf(h.x, h.z);
      mobs[cell] = (mobs[cell] as number) + 1 / homes.length;
    }
  }
  const minWalkable = CELL_MIN_WALKABLE_SHARE * CELL_M * CELL_M;
  return [...walkable].flatMap((m2, cell) =>
    m2 >= minWalkable && (mobs[cell] as number) < CELL_EMPTY_BELOW
      ? [{ x: (cell % cols) * CELL_M, z: Math.floor(cell / cols) * CELL_M }]
      : [],
  );
}

const rectOf = (areaId: string) => {
  const rect = zone.areas.find((area) => area.id === areaId)?.rect;
  if (!rect) throw new Error(`no area ${areaId}`);
  return rect;
};
/** Distance from a rectangle (0 inside). */
const outside = (r: ReturnType<typeof rectOf>, p: { x: number; z: number }) =>
  Math.hypot(
    Math.max(r.x - p.x, 0, p.x - r.x - r.width),
    Math.max(r.z - p.z, 0, p.z - r.z - r.depth),
  );

describe('mob density of the open world (M4.13)', () => {
  it('spawns every mob of the zone on reachable ground, inside its circle', () => {
    const total = residents.reduce((sum, spawn) => sum + spawn.count, 0);
    const reached = reachableFrom(grid, zone.spawn_point.x, zone.spawn_point.z);
    const expected = residents.flatMap((spawn) => Array.from({ length: spawn.count }, () => spawn));
    for (const list of homes) {
      expect(list).toHaveLength(total);
      list.forEach((home, slot) => {
        expect(reached[cellIndexAt(grid, home.x, home.z)], JSON.stringify(home)).toBe(1);
        const spawn = expected[slot];
        if (!spawn || !('center' in spawn)) return;
        const d = Math.hypot(home.x - spawn.center.x, home.z - spawn.center.z);
        expect(d, JSON.stringify(home)).toBeLessThanOrEqual(spawn.radius + 1e-9);
      });
    }
  });

  it('has company on every side of the town and at the crossroads', () => {
    for (const [name, point] of Object.entries(PLACES)) {
      const counts = near(point, PLACE_RADIUS_M);
      expect(mean(counts), `${name}: ${counts.join(' ')}`).toBeGreaterThanOrEqual(PLACE_MIN_MEAN);
      expect(Math.min(...counts), name).toBeGreaterThanOrEqual(PLACE_MIN_PER_SEED);
    }
    const ring = homes.map(
      (list) => list.filter((h) => townDistance(h) > 0 && townDistance(h) <= RING_M).length,
    );
    expect(mean(ring), `ring: ${ring.join(' ')}`).toBeGreaterThanOrEqual(RING_MIN_MEAN);
  });

  it('shows a mob near every point of the first roads', () => {
    for (let i = 0; i + 1 < ROAD.length; i++) {
      const a = ROAD[i] as { x: number; z: number };
      const b = ROAD[i + 1] as { x: number; z: number };
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      for (let t = 0; t <= length; t += ROAD_STEP_M) {
        const p = { x: a.x + ((b.x - a.x) * t) / length, z: a.z + ((b.z - a.z) * t) / length };
        const counts = near(p, ROAD_RADIUS_M);
        const where = `(${p.x.toFixed(0)}, ${p.z.toFixed(0)}): ${counts.join(' ')}`;
        expect(mean(counts), where).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('keeps aggressive mobs away from the town', () => {
    for (const list of homes) {
      const close = list.filter(
        (h) => content.mobs[h.mob]?.ai.type === 'aggressive' && townDistance(h) <= RING_M,
      );
      expect(close).toEqual([]);
    }
  });

  it('leaves few empty corners in the world', () => {
    const empty = emptyCells();
    const inland = empty.filter(({ z }) => z < COAST_Z);
    expect(inland.length, inland.map(at).join(' ')).toBeLessThanOrEqual(MAX_EMPTY_CELLS);
  });

  it('leaves hardly any ground outside the towns without company (M4.18)', () => {
    const list = homes[0] as Home[];
    expect(list.length).toBeGreaterThanOrEqual(MIN_MOBS);
    expect(zone.areas.some(({ id }) => id === CASTLE_AREA)).toBe(true);
    // H1: the castle is lived in, not wild: nobody attacks there, and its people and armours are the company.
    const towns = zone.areas.filter(({ id, kind }) => kind === 'town' || id === CASTLE_AREA);
    const reached = reachableFrom(grid, zone.spawn_point.x, zone.spawn_point.z);
    /** Share of the open ground farther than `COMPANY_M` from every one of these creatures. */
    const lonely = (company: readonly Home[], from: number, to: number): number => {
      let all = 0;
      let alone = 0;
      for (let z = from + COMPANY_STEP_M / 2; z < to; z += COMPANY_STEP_M) {
        for (let x = COMPANY_STEP_M / 2; x < zone.size.width; x += COMPANY_STEP_M) {
          if (reached[cellIndexAt(grid, x, z)] !== 1 || (x < 256 && z < 256)) continue;
          if (towns.some(({ rect }) => outside(rect, { x, z }) === 0)) continue;
          all += 1;
          if (!company.some((h) => Math.hypot(h.x - x, h.z - z) <= COMPANY_M)) alone += 1;
        }
      }
      return alone / all;
    };
    // The spawns of M4.18 stand at the end of the list, so the first ones are the world before it: 27 and 43 %.
    const before = list.slice(0, MOBS_BEFORE);
    for (const [from, to] of [
      [0, COAST_Z],
      [COAST_Z, zone.size.depth],
    ] as const) {
      expect(lonely(before, from, to)).toBeGreaterThan(0.25);
      expect(lonely(list, from, to)).toBeLessThanOrEqual(MAX_LONELY_SHARE);
    }
  });

  it('leaves room between round groups with hunters (M4.18)', () => {
    const groups = new Map<string, { x: number; z: number; radius: number; hunts: boolean }>();
    for (const spawn of zone.spawns) {
      if (!('center' in spawn)) continue;
      const { x, z } = spawn.center;
      const group = groups.get(`${x}|${z}`) ?? { x, z, radius: spawn.radius, hunts: false };
      group.hunts ||= content.mobs[spawn.mob]?.ai.type === 'aggressive';
      groups.set(`${x}|${z}`, group);
    }
    const hunters = [...groups.values()].filter(({ hunts }) => hunts);
    expect(hunters.length).toBeGreaterThan(20);
    for (const a of hunters) {
      for (const b of hunters) {
        if (a === b) continue;
        const gap = Math.hypot(a.x - b.x, a.z - b.z) - a.radius - b.radius;
        expect(gap, `${at(a)} and ${at(b)}`).toBeGreaterThanOrEqual(GROUP_GAP_M);
      }
    }
  });

  it('lets the world sleep while nobody is around', () => {
    const sim = sims[0] as Simulation;
    for (let i = 0; i < SETTLE_TICKS; i++) sim.step();
    const mobs = sim.world.query(Mob);
    const dormant = mobs.filter((entity) => isDormant(sim.world, entity)).length;
    expect(dormant / mobs.length).toBeGreaterThanOrEqual(MIN_DORMANT_SHARE);
  });
});

describe('the coast (M6.3)', () => {
  const coastOf = (list: Home[]) => list.filter(inMeadows);

  it('has its 150 mobs inside the region and nobody aggressive near the port or its people', () => {
    const vale = rectOf(COAST_AREA);
    const port = rectOf(PORT_AREA);
    const people = zone.npcs.filter(inMeadows);
    expect(people.length).toBeGreaterThanOrEqual(13);
    for (const list of homes) {
      const coast = coastOf(list);
      expect(coast).toHaveLength(COAST_MOBS);
      expect(coast.filter((h) => outside(vale, h) > MEADOWS.border)).toEqual([]);
      const wild = coast.filter((h) => content.mobs[h.mob]?.ai.type === 'aggressive');
      expect(wild.length).toBeGreaterThan(0);
      expect(wild.filter((h) => outside(port, h) < RING_M)).toEqual([]);
      for (const person of people) {
        const close = wild.filter((h) => Math.hypot(h.x - person.x, h.z - person.z) < RING_M);
        expect(close, person.npc).toEqual([]);
      }
    }
  });

  it('leaves few empty corners outside the port', () => {
    const port = rectOf(PORT_AREA);
    const middle = CELL_M / 2;
    const empty = emptyCells().filter(
      ({ x, z }) =>
        inMeadows({ x: x + middle, z }) && outside(port, { x: x + middle, z: z + middle }) > 0,
    );
    expect(empty.length, empty.map(at).join(' ')).toBeLessThanOrEqual(COAST_MAX_EMPTY_CELLS);
  });

  it('keeps its hunting grounds open: room to see and to fight around every mob', () => {
    const nav = navGridFor(content, ZONE_ID);
    const shares = homes.flatMap((list) =>
      coastOf(list).map((h) => {
        let free = 0;
        for (let i = 0; i < OPEN_RAYS; i++) {
          const angle = (2 * Math.PI * i) / OPEN_RAYS;
          const to = { x: h.x + OPEN_M * Math.sin(angle), z: h.z + OPEN_M * Math.cos(angle) };
          if (hasLineOfSight(nav, h, to)) free++;
        }
        return { ...h, share: free / OPEN_RAYS };
      }),
    );
    const closed = shares.filter(({ share }) => share < OPEN_MIN_SHARE);
    expect(
      closed.length / shares.length,
      closed.map((h) => `${h.mob} ${at(h)} ${h.share.toFixed(2)}`).join(' | '),
    ).toBeLessThanOrEqual(OPEN_MAX_TIGHT);
    for (const kind of new Set(shares.map(({ mob }) => mob))) {
      const own = shares.filter(({ mob }) => mob === kind).map(({ share }) => share);
      expect(mean(own), kind).toBeGreaterThan(OPEN_MIN_MEAN);
    }
  });
});
