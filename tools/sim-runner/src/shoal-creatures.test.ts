/**
 * P2 (docs/milestones/T2.md §3.1, §8): everybody of Odlivové mělčiny on the real map, through the real GAME_MODULES: company nearly everywhere, nobody hostile
 * for whoever keeps to the chain, and each kind a fair fight for both classes of its level. The pairs of the Bdělí: ./vigil.test, Pan domácí:
 * ./landlord.test, the ladder of the numbers: ./tempo.test.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, Mob as MobTemplate, Zone } from '@ronnage/content-schema';
import { tidePeriodMs } from '@ronnage/shared';
import {
  applyDamage,
  autoAttackTargetOf,
  findPlayerEntity,
  GAME_MODULES,
  isAlive,
  Mob,
  MOVEMENT_COMMANDS,
  Position,
  PRESENCE_COMMANDS,
  QUESTS_COMMANDS,
  SPAWN_COMMANDS,
} from '@ronnage/sim';
import { contextOf, createTestSimulation, runTicks } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { VIGIL_BAND } from './camps';
import { cellIndexAt, reachableFrom, scenarioGrid } from './nav';
import { MAGE, partyFight, placesOf, WARDEN, type PartyResult } from './party';
import { shoalsOf } from './shoals-testing';
import { hourOf } from './tide-hour';
import { setHour, tideOfZone, visitorAt, walkTo } from './tide-testing';

const ZONE_ID = 'zone.greenhollow';
const LAND_Z = 1536;
const RUNS = 20;
const SEEDS = [1, 2, 3];
/** How far one looks for company, and the share of the open ground without any. */
const COMPANY_M = 32;
const COMPANY_STEP_M = 8;
const MAX_LONELY_SHARE = 0.15;
/** Middle of a group that strikes: at least this far from the chain and from the middle of a gully (m), so nobody of it sees who passes there. */
const FROM_WAYS_M = 27;

interface Point {
  x: number;
  z: number;
}
let content: ContentBundle;
let zone: Zone;
let rows: Zone['spawns'];
let homes: (Point & { mob: string })[][];

beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  zone = content.zones[ZONE_ID]!;
  rows = zone.spawns.filter((spawn) => 'center' in spawn && spawn.center.z >= LAND_Z);
  homes = SEEDS.map((seed) => {
    const { sim } = populated(seed);
    return sim.world.query(Mob).map((entity) => {
      const { templateId, homeX, homeZ } = sim.world.require(entity, Mob);
      return { mob: templateId, x: homeX, z: homeZ };
    });
  });
});

function populated(seed: number) {
  const sim = createTestSimulation({ modules: GAME_MODULES, seed, content });
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE_ID } });
  sim.step();
  return { sim };
}
const metres = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const mobOf = (id: string): MobTemplate => content.mobs[id]!;
const strikes = (id: string) => mobOf(id).ai.type === 'aggressive';
/** Distance of a point from a line of points. */
function fromLine(line: readonly (readonly [number, number])[], { x, z }: Point): number {
  return Math.min(
    ...line.slice(1).map(([x1, z1], i) => {
      const [x0, z0] = line[i]!;
      const [dx, dz] = [x1 - x0, z1 - z0];
      const t = Math.max(
        0,
        Math.min(1, ((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz || 1)),
      );
      return Math.hypot(x - x0 - t * dx, z - z0 - t * dz);
    }),
  );
}

describe('who lives on the shoals', () => {
  it('are 219 creatures of the levels 21 to 23 and Pan domácí, who comes with the flood', () => {
    const count = (list: Zone['spawns']) => list.reduce((sum, row) => sum + row.count, 0);
    expect(count(rows.filter(({ phase }) => !phase))).toBe(219);
    expect(rows.filter(({ phase }) => phase).map(({ mob, phase }) => [mob, phase])).toEqual([
      ['mob.landlord', { from: 'flood', to: 'ebb' }],
    ]);
    for (const { mob, rare } of rows)
      for (const id of rare ? [mob, rare.mob] : [mob]) {
        const { level, drop_table } = mobOf(id);
        expect(level >= 21 && level <= 23, id).toBe(true);
        expect(drop_table, id).toMatch(/^drop\.(tide_flats|landlord)$/);
      }
  });

  it('nobody is alone there for long: at most 15 % of the land without anybody in sight', () => {
    const grid = scenarioGrid(content, ZONE_ID);
    const reached = reachableFrom(grid, zone.spawn_point.x, zone.spawn_point.z);
    const onShoals = shoalsOf(content.maps[zone.map!]!);
    const towns = zone.areas.filter(({ kind }) => kind === 'town');
    for (const list of homes) {
      let [all, alone] = [0, 0];
      for (let z = 1392 + COMPANY_STEP_M / 2; z < zone.size.depth; z += COMPANY_STEP_M) {
        for (let x = COMPANY_STEP_M / 2; x < zone.size.width; x += COMPANY_STEP_M) {
          if (!onShoals(x, z) || reached[cellIndexAt(grid, x, z)] !== 1) continue;
          const isTown = towns.some(
            ({ rect: r }) => x >= r.x && z >= r.z && x < r.x + r.width && z < r.z + r.depth,
          );
          if (isTown) continue;
          all += 1;
          if (!list.some((home) => metres(home, { x, z }) <= COMPANY_M)) alone += 1;
        }
      }
      expect(all).toBeGreaterThan(2500);
      expect(alone / all).toBeLessThanOrEqual(MAX_LONELY_SHARE);
    }
  });

  it('whoever strikes keeps away from the chain, the gullies and the places one arrives at', () => {
    const { chain, gullies } = zone.tide!;
    const lines = [chain!.line, ...gullies.map(({ line }) => line)];
    const points = [
      ...zone.waystones!,
      ...zone.respawn_points!.map(({ point }) => point),
      ...zone.npcs,
    ].filter(({ z }) => z >= LAND_Z);
    for (const row of rows) {
      if (!strikes(row.mob) || !('center' in row) || row.phase) continue;
      const near = Math.min(...lines.map((line) => fromLine(line, row.center)));
      const label = `${row.mob} (${row.center.x}, ${row.center.z})`;
      expect(near, label).toBeGreaterThanOrEqual(FROM_WAYS_M);
      const { aggro_range, wander_m = 6 } = mobOf(row.mob).ai;
      expect(near - row.radius - wander_m, label).toBeGreaterThan(aggro_range);
      for (const point of points)
        expect(metres(point, row.center) - row.radius, label).toBeGreaterThanOrEqual(20);
    }
  });

  it('a level 4 walks from the Bludice along the whole chain to the last stone without a blow, with everybody at home', () => {
    const at = { x: 262, z: 1452 };
    for (const seed of SEEDS) {
      const { sim } = populated(seed);
      const { world } = sim;
      sim.enqueue({
        type: PRESENCE_COMMANDS.spawn,
        actor: null,
        payload: {
          ...{ characterId: 'walker', name: 'Zkouška', classId: MAGE, zoneId: ZONE_ID },
          ...{ position: { ...at, heading: 0 }, progress: { level: 4, xp: 0, sp: 0 } },
        },
      });
      sim.step();
      const walker = findPlayerEntity(world, 'walker')!;
      let blows = 0;
      sim.bus.on('combat.attack_resolved', ({ dst }) => (blows += Number(dst === walker)));
      sim.bus.on('marks.ended', ({ hit }) => (blows += Number(hit.includes(walker))));
      // A stop at every bend: first the ridge, then round Nádech.
      for (const to of [
        { x: 404, z: 1668 },
        { x: 308, z: 1896 },
        { x: 334, z: 1971 },
      ]) {
        sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: walker, payload: { ...to, seq: 1 } });
        for (let i = 0; i < 1200; i++) {
          sim.step();
          if (metres(world.require(walker, Position), to) < 1) break;
        }
        expect(metres(world.require(walker, Position), to)).toBeLessThan(1);
      }
      expect(blows, `seed ${seed}`).toBe(0);
    }
  });
});

describe('the way from Brodec to Dvorek at flood', () => {
  it('brings nobody who strikes to the lamps of Pan domácí', () => {
    // Beside him the same land without him: he strikes everybody.
    const quiet = {
      ...content,
      zones: { ...content.zones, [ZONE_ID]: { ...zone, spawns: rows.filter((row) => !row.phase) } },
    };
    const worldMs = hourOf(tideOfZone(content), 'flood', 1);
    for (const seed of [1, 2, 3, 4, 5]) {
      const sim = createTestSimulation({ modules: GAME_MODULES, seed, content: quiet });
      sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE_ID } });
      const visitor = visitorAt({
        ...{ content: quiet, sim, worldMs, level: 22 },
        x: 444,
        z: 1690,
      });
      const { world } = sim;
      const seen = new Set<string>();
      for (const to of [
        { x: 436, z: 1770 },
        { x: 421, z: 1777 },
        { x: 451, z: 1777 },
      ]) {
        expect(walkTo(visitor, to.x, to.z).missM).toBeLessThan(1);
        for (let i = 0; i < 100; i++) {
          sim.step();
          for (const one of world.query(Mob))
            if (autoAttackTargetOf(world, one) !== null)
              seen.add(world.require(one, Mob).templateId);
        }
      }
      expect([...seen], `seed ${seed}`).toEqual([]);
    }
  });
});

describe('the thanks for the lamps of Dvorek', () => {
  it('comes once a tide to a friend of level 4, and to nobody who fought or is a bot', () => {
    const tide = tideOfZone(content);
    const flood = hourOf(tide, 'flood', 1);
    const sim = createTestSimulation({ modules: GAME_MODULES, seed: 3, content });
    const ctx = contextOf(sim);
    sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE_ID } });
    const come = (id: string, level: number, x: number, bot = false) =>
      visitorAt({ ...{ content, sim, worldMs: flood, z: 1777 }, ...{ id, level, x, bot } });
    const helper = come('helper', 4, 421);
    const all = [helper, come('bot', 20, 421.5, true), come('hero', 22, 451)];
    const thanked: number[] = [];
    sim.bus.on('quests.lamps_thanked', ({ entity }) => thanked.push(entity));
    const lord = () =>
      sim.world
        .query(Mob)
        .find(
          (one) =>
            sim.world.require(one, Mob).templateId === 'mob.landlord' && isAlive(sim.world, one),
        );
    for (const tides of [1, 2]) {
      setHour(sim, flood + (tides - 1) * tidePeriodMs(tide));
      runTicks(sim, 20);
      for (const isHere of [true, false]) {
        for (const { send } of all) send(QUESTS_COMMANDS.use, { objectId: 'dvorek_lamps' });
        runTicks(sim, 30);
        const at = lord();
        expect(at !== undefined).toBe(isHere);
        if (at !== undefined) applyDamage(ctx, at, 1e6, all[2]!.entity);
        runTicks(sim, 5);
      }
      expect(thanked).toEqual(Array.from({ length: tides }, () => helper.entity));
    }
  });
});

describe('fights with them', () => {
  const fights = (mob: MobTemplate, classId: string, draughts: number): PartyResult[] =>
    Array.from({ length: RUNS }, (_, i) =>
      partyFight({
        ...{ content, zoneId: ZONE_ID, mob, party: [classId], level: mob.level, gear: 'beacon' },
        ...{ seed: i + 1, draughts, place: i % placesOf(content, ZONE_ID, mob.id).length },
      }),
    );
  const mean = (results: PartyResult[], of: (r: PartyResult) => number) =>
    results.reduce((sum, r) => sum + of(r), 0) / results.length;
  const line = (id: string, results: PartyResult[]) =>
    `${id}: ${results.filter(({ won }) => won).length} of ${RUNS}, ${mean(results, (r) => r.seconds).toFixed(0)} s, ` +
    `${(100 * mean(results, (r) => r.hpLeft)).toFixed(0)} % health left`;

  it.each([WARDEN, MAGE])(
    '%s of their level wins alone in the best gear of Hláska, without a draught',
    (classId) => {
      const ids = [...new Set(rows.filter(({ phase }) => !phase).map(({ mob }) => mob))];
      const kinds = ids.map(mobOf).filter(({ ai }) => ai.pack_call?.band !== VIGIL_BAND);
      expect(kinds).toHaveLength(6);
      const broken: string[] = [];
      for (const mob of kinds) {
        const results = fights(mob, classId, 0);
        const took = mean(results, (r) => r.seconds);
        const isWon = results.every(({ won }) => won) && mean(results, (r) => r.hpLeft) >= 0.5;
        if (!isWon || took < 4 || took > 45) broken.push(line(mob.id, results));
      }
      expect(broken).toEqual([]);
    },
    180_000,
  );

  it.each([WARDEN, MAGE])('%s beats Hubertův bratranec alone, it takes its time', (classId) => {
    const results = fights(mobOf('mob.bucket_cousin'), classId, 1);
    const label = line('cousin', results);
    expect(results.filter(({ won }) => won).length, label).toBeGreaterThanOrEqual(RUNS * 0.9);
    expect(
      mean(results, (r) => r.seconds),
      label,
    ).toBeGreaterThan(15);
  });
});
