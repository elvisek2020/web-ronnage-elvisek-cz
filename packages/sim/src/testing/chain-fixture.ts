/**
 * R2.3 test fixture: one invented chain of events with a step of every kind, both ways through and both aftermaths, for the sim,
 * the server room and the tools. Short times, never the real game content. Pure data: imports nothing from `./index`.
 *
 *     smoke (douse) ── won ──► trail (hunt) ── won ──► aftermath `quiet`
 *        └─ lost ──► store (defend) ── won ──► trail     └─ lost ──► pause
 *                        └─ lost ──► aftermath `smother`
 */
import type { ContentBundle, EventChain, Mob } from '@ronnage/content-schema';

export const TEST_CHAIN_ID = 'event.test_chain';
/** One step, only by a command, no pause worth the name: like the drill of the invasions. */
export const TEST_CHAIN_DRILL_ID = 'event.test_chain_drill';
export const TEST_CHAIN_FIRE = 'test_fire';
export const TEST_CHAIN_BAND = 'test_ash';
/** Below it nobody takes part. */
export const TEST_CHAIN_LEVEL = 3;

const mob = (
  name: string,
  stats: Partial<Mob['stats']> = {},
  ai: Partial<Mob['ai']> = {},
): Mob => ({
  id: `mob.${name}`,
  name_key: `mob.${name}.name`,
  level: 3,
  rank: 'normal',
  appearance: { model: 'wolf', color: '#554f4a', scale: 1 },
  stats: {
    hp: 30,
    mp: 0,
    patk: 1,
    pdef: 0,
    matk: 0,
    mdef: 0,
    atk_speed: 1,
    move_speed: 4,
    attack_range: 1.5,
    ...stats,
  },
  ai: { type: 'passive', aggro_range: 0, leash_range: 30, ...ai },
  xp: 0,
  sp: 0,
  respawn_s: 10,
  skills: [],
});
export const TEST_CHAIN_GUARD = mob('test_ash_guard');
export const TEST_CHAIN_MASTER = mob('test_ash_master', { hp: 60 });
/** Lives in slots of the zone (`respawn` of the aftermath `quiet`), never part of a step. */
export const TEST_CHAIN_CAMPER = mob(
  'test_ash_camper',
  {},
  { pack_call: { radius_m: 5, band: TEST_CHAIN_BAND } },
);

export interface TestChainOptions {
  /** Everything lies within 40 × 30 m from here on. */
  origin?: { x: number; z: number };
}

/** Places of the chain, for tests that stand there. */
export function testChainPlaces({ origin = { x: 60, z: 110 } }: TestChainOptions = {}) {
  const at = (x: number, z: number) => ({ x: origin.x + x, z: origin.z + z });
  return {
    fires: [at(0, 5), at(10, 5), at(20, 5)],
    camp: at(10, 20),
    storeFrom: at(32, 25),
    store: at(32, 5),
    patrol: at(20, 20),
    /** In the area, in reach of nothing. */
    waiting: at(5, 12),
    campers: at(35, 28),
  };
}

export function testChain(zoneId: string, options: TestChainOptions = {}): EventChain {
  const places = testChainPlaces(options);
  const reward: EventChain['steps'][string]['reward'] = {
    min_share: 0.1,
    threshold_cap: 20,
    hold_s: 30,
    xp: 100,
    sp: 10,
    currency: 50,
    item_chance: 0,
    items: [],
  };
  const guard = (count: number) => [{ mob: TEST_CHAIN_GUARD.id, count }];
  const text = (name: string) => ({
    name_key: `event.test_chain.${name}.name`,
    notice_key: `event.test_chain.${name}.notice`,
  });
  return {
    id: TEST_CHAIN_ID,
    name_key: 'event.test_chain.name',
    zone: zoneId as EventChain['zone'],
    start: 'smoke',
    presence: { area: 'test_waste', stay_s: 3 },
    min_level: TEST_CHAIN_LEVEL,
    pause_s: 60,
    contract_pause_s: 10,
    resume: { announce_s: 4, max_age_s: 100 },
    result_s: 2,
    max_alive: 8,
    scale: { per_fighter: 0.7, max_fighters: 3, radius_m: 30 },
    contribution: { heal_weight: 1, first_hit_points: 2, support_points: 3, object_points: 20 },
    failure_share: 0.4,
    steps: {
      smoke: {
        ...text('smoke'),
        kind: 'douse',
        place: { center: places.fires[1]!, radius: 15 },
        announce_s: 2,
        duration_s: 40,
        object: {
          id: TEST_CHAIN_FIRE,
          model: 'foreign_fire',
          points: places.fires,
          use_s: 1,
          use_radius_m: 3,
        },
        guards: { mobs: guard(1), radius: 0.5 },
        relief: { after: 2, mobs: guard(1) },
        on_success: { step: 'trail' },
        on_failure: { step: 'store' },
        reward,
      },
      trail: {
        ...text('trail'),
        kind: 'hunt',
        place: { center: places.camp, radius: 10 },
        announce_s: 2,
        duration_s: 30,
        target: TEST_CHAIN_MASTER.id,
        companions: guard(2),
        spawn: { center: places.camp, radius: 1 },
        on_success: { aftermath: 'quiet' },
        on_failure: {},
        reward,
      },
      store: {
        ...text('store'),
        kind: 'defend',
        place: { center: places.store, radius: 12 },
        announce_s: 2,
        duration_s: 60,
        target: places.store,
        spawn: { center: places.storeFrom, radius: 1 },
        waves: [{ mobs: guard(1) }, { mobs: guard(2) }],
        wave_gap_s: 1,
        wave_interval_s: 20,
        breach: { mobs: 2, radius_m: 6, hold_s: 3 },
        on_success: { step: 'trail' },
        on_failure: { aftermath: 'smother' },
        reward,
      },
    },
    aftermaths: {
      quiet: {
        ...text('quiet'),
        duration_s: 40,
        look: 'calm',
        places: [{ center: places.campers, radius: 10 }],
        respawn: { band: TEST_CHAIN_BAND, keep_every: 2 },
      },
      smother: {
        ...text('smother'),
        duration_s: 30,
        look: 'smoke',
        places: [{ center: places.campers, radius: 10 }],
        patrols: [{ mobs: guard(2), spawn: { center: places.patrol, radius: 1 } }],
      },
    },
  };
}

/** One fire, nobody guards it for long, paid at once; `presence` is missing. */
export function testChainDrill(zoneId: string, options: TestChainOptions = {}): EventChain {
  const { presence: _presence, steps, ...chain } = testChain(zoneId, options);
  const { smoke } = steps;
  if (smoke?.kind !== 'douse') throw new Error('testChainDrill: the first step is no douse');
  const { relief: _relief, ...one } = smoke;
  return {
    ...chain,
    id: TEST_CHAIN_DRILL_ID,
    name_key: 'event.test_chain_drill.name',
    start: 'spark',
    steps: {
      spark: {
        ...one,
        object: { ...one.object, id: 'test_spark', points: one.object.points.slice(0, 1) },
        on_success: {},
        on_failure: {},
      },
    },
    aftermaths: {},
  };
}

/**
 * A content with the chain and its drill in a zone, the area `test_waste` they need, and four campers in slots of their own.
 * Keeps the events the content already has.
 */
export function withTestChain(
  content: ContentBundle,
  zoneId: string,
  options: TestChainOptions = {},
): ContentBundle {
  const zone = content.zones[zoneId];
  if (!zone) throw new Error(`withTestChain: no zone ${zoneId}`);
  const { origin = { x: 60, z: 110 } } = options;
  const own = [TEST_CHAIN_GUARD, TEST_CHAIN_MASTER, TEST_CHAIN_CAMPER];
  const events = content.events ?? {
    timezone: 'Europe/Prague',
    invasions: [],
    xp_boost: { max_factor: 3, manual_max_hours: 72, windows: [] },
    schedule: { invasions: [] },
  };
  return {
    ...content,
    mobs: { ...content.mobs, ...Object.fromEntries(own.map((entry) => [entry.id, entry])) },
    events: { ...events, chains: [testChain(zoneId, options), testChainDrill(zoneId, options)] },
    zones: {
      ...content.zones,
      [zoneId]: {
        ...zone,
        areas: [
          ...zone.areas,
          {
            id: 'test_waste',
            name_key: 'area.test.test_waste',
            kind: 'wild',
            rect: { x: origin.x - 2, z: origin.z, width: 40, depth: 30 },
          },
        ],
        spawns: [
          ...zone.spawns,
          {
            mob: TEST_CHAIN_CAMPER.id,
            count: 4,
            center: testChainPlaces(options).campers,
            radius: 1,
          },
        ],
      },
    },
  };
}
