/**
 * Rare hunts (docs/milestones/M4.18.md §4): the count belongs to the hunter, the wanted mob comes at the latest after
 * `after` ordinary kills on its ground, once, and never while one lives.
 */
import type { ContentBundle, Quest, RareSpawn } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../core';
import { runTicks, WORLD_TEST_ZONE_ID } from '../../testing';
import { QUEST_MOBS_AT, questWorld, TEST_KEEPER_ID } from '../../testing/quest-world';
import { TRADE_MOB } from '../../testing/trade-fixture';
import { livingMobOf, Mob } from '../spawn';
import { applyDamage } from '../vitals';
import { contextOf } from '../../testing';
import { isHuntComing, questLogOf } from './index';

const RARE = 'mob.test_rare';
const AFTER = 4;
const hunt: Quest = {
  id: 'quest.test_rare_hunt',
  category: 'side',
  rare_hunt: true,
  min_level: 1,
  giver: TEST_KEEPER_ID,
  stages: [{ objectives: [{ id: 'a', kind: 'kill', mobs: [RARE], count: 1 }] }],
  rewards: { xp: 1, sp: 1, currency: 0 },
};

/** The crowd of the fixture brings the rare mob by chance never, for a hunter after four kills. */
const withRare = (content: ContentBundle, lair?: RareSpawn['lair']): ContentBundle => {
  const zone = content.zones[WORLD_TEST_ZONE_ID]!;
  const rare = { mob: RARE, chance: 0, after: AFTER, lair } as const;
  return {
    ...content,
    mobs: {
      ...content.mobs,
      [RARE]: { ...content.mobs[TRADE_MOB.id]!, id: RARE, rank: 'rare', respawn_s: 15 },
    },
    zones: {
      ...content.zones,
      [zone.id]: { ...zone, spawns: zone.spawns.map((spawn) => ({ ...spawn, rare })) },
    },
  };
};
const setup = (lair?: RareSpawn['lair']) =>
  questWorld({ extra: [hunt], change: (content) => withRare(content, lair) });
const rows = (kills?: number) => ({
  active: [
    {
      questId: hunt.id,
      period: '',
      stage: 0,
      counts: {},
      points: {},
      ...(kills ? { hunt: { a: kills } } : {}),
    },
  ],
});
const at = QUEST_MOBS_AT;

describe('rare hunts (M4.18)', () => {
  const kills = (w: ReturnType<typeof setup>, entity: EntityId) =>
    questLogOf(w.sim.world, entity)?.active.get(hunt.id)?.hunt?.a;
  const living = (w: ReturnType<typeof setup>) =>
    livingMobOf(w.sim.world, WORLD_TEST_ZONE_ID, RARE);

  const HUNT = hunt.id;
  const slay = (w: ReturnType<typeof setup>, entity: EntityId) =>
    applyDamage(contextOf(w.sim), living(w) as EntityId, 1_000_000, entity);

  it('counts for the hunter only, brings the mob for sure, and the count is full until it is dead', () => {
    const w = setup();
    const hunter = w.join('h', { at, rows: rows() });
    const other = w.join('o', { at });
    for (let i = 1; i < AFTER; i++) {
      w.kill(hunter);
      expect(kills(w, hunter)).toBe(i);
    }
    w.kill(other);
    expect(kills(w, hunter)).toBe(AFTER - 1);
    expect(isHuntComing(contextOf(w.sim), hunter, HUNT)).toBe(false);
    w.kill(hunter);
    expect(kills(w, hunter)).toBe(AFTER);
    expect(living(w)).toBeNull();
    expect(isHuntComing(contextOf(w.sim), hunter, HUNT)).toBe(true);
    runTicks(w.sim, 100);
    expect(living(w)).not.toBeNull();
    expect(isHuntComing(contextOf(w.sim), hunter, HUNT)).toBe(false);
    slay(w, hunter);
    expect(questLogOf(w.sim.world, hunter)?.active.get(HUNT)?.counts.a).toBe(1);
  });

  it('a called mob with a lair comes there, not where the last one died', () => {
    const lair = { center: { x: at.x + 20, z: at.z + 12 }, radius: 2 };
    const w = setup(lair);
    const hunter = w.join('h', { at, rows: rows(AFTER - 1) });
    w.kill(hunter);
    runTicks(w.sim, 100);
    const { homeX, homeZ } = w.sim.world.require(living(w)!, Mob);
    expect(Math.hypot(homeX - lair.center.x, homeZ - lair.center.z)).toBeLessThanOrEqual(2);
    slay(w, hunter);
    expect(questLogOf(w.sim.world, hunter)?.active.get(HUNT)?.counts.a).toBe(1);
  });

  it('nothing counts while it is on its way or lives', () => {
    const w = setup();
    const first = w.join('a', { at, rows: rows(AFTER - 1) });
    const second = w.join('b', { at, rows: rows(1) });
    w.kill(first);
    runTicks(w.sim, 5);
    w.kill(second);
    expect(kills(w, second)).toBe(1);
    runTicks(w.sim, 100);
    expect(living(w)).not.toBeNull();
    w.kill(second);
    expect(kills(w, second)).toBe(1);
  });

  it('a restart between the call and the kill costs one more creature, not the hunt', () => {
    const w = setup();
    const hunter = w.join('h', { at, rows: rows(AFTER) });
    expect(living(w)).toBeNull();
    w.kill(hunter);
    runTicks(w.sim, 100);
    expect(living(w)).not.toBeNull();
  });

  it('a stranger takes the mob: the caller keeps half, another hunter everything', () => {
    const w = setup();
    const first = w.join('a', { at, rows: rows(AFTER - 1) });
    const second = w.join('b', { at, rows: rows(AFTER) });
    const stranger = w.join('s', { at });
    w.kill(first);
    runTicks(w.sim, 100);
    slay(w, stranger);
    expect([kills(w, first), kills(w, second)]).toEqual([AFTER / 2, AFTER]);
    w.kill(second);
    expect(isHuntComing(contextOf(w.sim), second, HUNT)).toBe(true);
  });

  it('a caller who is away when a friend takes the mob pays as well, once', () => {
    const w = setup();
    const first = w.join('a', { at, rows: rows(AFTER - 1) });
    const friend = w.join('s', { at });
    w.kill(first);
    runTicks(w.sim, 100);
    w.sim.world.destroyEntity(first);
    slay(w, friend);
    const again = w.join('a', { at, rows: rows(AFTER) });
    w.kill(again);
    expect(kills(w, again)).toBe(AFTER / 2 + 1);
    w.kill(again);
    expect(kills(w, again)).toBe(AFTER);
  });

  it('a hunt for two starts again after the first one', () => {
    const w = questWorld({
      extra: [
        { ...hunt, stages: [{ objectives: [{ id: 'a', kind: 'kill', mobs: [RARE], count: 2 }] }] },
      ],
      change: (content) => withRare(content),
    });
    const hunter = w.join('h', { at, rows: rows(AFTER - 1) });
    w.kill(hunter);
    runTicks(w.sim, 100);
    slay(w, hunter);
    expect(kills(w, hunter)).toBe(0);
    w.kill(hunter);
    expect(kills(w, hunter)).toBe(1);
  });
});

/** Popelný kotel in small: one elite whose slot brings the rare mob, and a crowd around it. */
describe('a ground with a strong mob of its own (M4.18)', () => {
  const ELITE = 'mob.test_elite';
  const setup = () =>
    questWorld({
      extra: [hunt],
      change: (content) => {
        const full = withRare(content);
        const zone = full.zones[WORLD_TEST_ZONE_ID]!;
        const [crowd] = zone.spawns;
        const { rare, ...plain } = crowd!;
        const mob = full.mobs[TRADE_MOB.id]!;
        return {
          ...full,
          mobs: {
            ...full.mobs,
            [ELITE]: { ...mob, id: ELITE, respawn_s: 60, ai: { ...mob.ai, leash_reset: true } },
          },
          zones: {
            ...full.zones,
            [zone.id]: {
              ...zone,
              spawns: [plain, { ...plain, mob: ELITE, count: 1, rare: rare! }],
            },
          },
        };
      },
    });
  const strong = (w: ReturnType<typeof setup>, templateId: string) =>
    livingMobOf(w.sim.world, WORLD_TEST_ZONE_ID, templateId);
  const kills = (w: ReturnType<typeof setup>, entity: EntityId) =>
    questLogOf(w.sim.world, entity)?.active.get(hunt.id)?.hunt?.a;

  it('the last kill of the crowd waits for the elite: never two strong ones at once', () => {
    const w = setup();
    const hunter = w.join('h', { at, rows: rows(AFTER - 1) });
    w.kill(hunter);
    expect(kills(w, hunter)).toBe(AFTER);
    runTicks(w.sim, 100);
    expect(strong(w, RARE)).toBeNull();
    applyDamage(contextOf(w.sim), strong(w, ELITE)!, 1_000_000, hunter);
    runTicks(w.sim, 100);
    expect(strong(w, RARE)).not.toBeNull();
    runTicks(w.sim, 1_000);
    expect(strong(w, ELITE)).toBeNull();
  });

  it('while the elite is dead the crowd calls the rare mob into its place', () => {
    const w = setup();
    const hunter = w.join('h', { at, rows: rows(AFTER - 2) });
    applyDamage(contextOf(w.sim), strong(w, ELITE)!, 1_000_000, hunter);
    w.kill(hunter);
    runTicks(w.sim, 100);
    expect(strong(w, RARE)).not.toBeNull();
    runTicks(w.sim, 1_000);
    expect(strong(w, ELITE)).toBeNull();
  });
});
