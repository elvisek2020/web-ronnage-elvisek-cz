/**
 * P3 (docs/milestones/T2.md §7.1, 4 and 7): given things only the flood opens, a contract with `use` and lamps, when somebody works at them, then the sea
 * and the day decide. Invented content.
 */
import type { ContentBundle, QuestObject } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../core';
import {
  contextOf,
  runTicks,
  TEST_QUEST_OBJECT,
  TEST_TIDE_MS,
  TEST_TRADER_ID,
  WORLD_TEST_ZONE_ID,
} from '../../testing';
import { questWorld, type QuestWorld } from '../../testing/quest-world';
import { seaByHand } from '../../testing/sea';
import { lampsIn } from '../lamps';
import { Player } from '../presence';
import { progressOf } from '../progression';
import { applyDamage } from '../vitals';
import { isUsingQuestObject, questLogOf, QUESTS_COMMANDS } from './index';

const HERBS = 'quest.test_herbs';
const DIG = 'contract.test_dig';
const LAMPS = 'test_lamps';
const [FIRST, SECOND] = TEST_QUEST_OBJECT.points;
/** Long enough for a channel (`use_s` 2). */
const DONE = 21;

/** The herbs open with the flood; a board with one contract to dig twice; two lamps at (20, 60) and (26, 60). */
function change(content: ContentBundle): ContentBundle {
  const quests = content.quests!;
  const zone = content.zones[WORLD_TEST_ZONE_ID]!;
  const [board] = quests.boards;
  return {
    ...content,
    quests: {
      ...quests,
      objects: quests.objects.map((object): QuestObject => ({ ...object, under_water: true })),
      boards: [
        {
          ...board!,
          per_day: 1,
          contracts: [
            {
              id: DIG,
              min_level: 1,
              objective: { id: 'a', kind: 'use', object: TEST_QUEST_OBJECT.id, count: 2 },
              rewards: { xp: 20, sp: 2, currency: 10 },
            },
          ],
        },
      ],
    },
    zones: {
      ...content.zones,
      [zone.id]: {
        ...zone,
        lamps: [
          {
            ...{ id: LAMPS, name_key: 'lamp.test.name', use_s: 2, use_radius_m: 3, burn_s: 5 },
            points: [
              { x: 20, z: 60 },
              { x: 26, z: 60 },
            ],
            quiets: { mob: 'mob.test_far', skill: 'skill.test_jab' },
            thanks: {
              ...{ xp_share: 0.02, min_xp: 7, sp_per_xp: 1, within_s: 10 },
              notice_key: 'lamp.test.thanks',
            },
          },
        ],
      },
    },
  };
}

function shore(worldMs: number, covers?: (at: { x: number; z: number }) => boolean) {
  const world = questWorld({ change });
  const high = (share: number) => share === 1;
  const sea = seaByHand(world.sim, worldMs, {
    covers: (at, share) => high(share) && (covers?.(at) ?? true),
  });
  return { world, sea };
}
const use = (world: QuestWorld, entity: EntityId, objectId: string = TEST_QUEST_OBJECT.id) =>
  world.run(QUESTS_COMMANDS.use, entity, { objectId });
const ends = (world: QuestWorld) =>
  world.log.flatMap((e) => (e.type === 'quests.use_ended' ? [e.payload.reason] : []));
const xpOf = ({ sim }: QuestWorld, entity: EntityId) =>
  progressOf(sim.world, sim.content, entity)!.xp;
const pointsOf = (world: QuestWorld, entity: EntityId, questId: string) =>
  questLogOf(world.sim.world, entity)?.active.get(questId)?.points;

describe('an object with under_water', () => {
  it('opens with the flood and is not there otherwise', () => {
    const { world, sea } = shore(TEST_TIDE_MS.ebb);
    const hero = world.join('hero');
    expect(world.accept(hero, HERBS)).toEqual({ ok: true });
    world.place(hero, FIRST);
    for (const ms of [TEST_TIDE_MS.ebb, TEST_TIDE_MS.rising]) {
      sea.worldMs = ms;
      expect(use(world, hero)).toEqual({ ok: false, reason: 'not_needed' });
    }
    sea.worldMs = TEST_TIDE_MS.flood;
    expect(use(world, hero)).toEqual({ ok: true });
    runTicks(world.sim, DONE);
    expect(ends(world)).toEqual(['done']);
    expect(pointsOf(world, hero, HERBS)).toEqual({ a: [0] });
  });

  it('goes to the open one beside a dry one, and says too far when none is near', () => {
    const { world } = shore(TEST_TIDE_MS.flood, ({ x, z }) => x === SECOND.x && z === SECOND.z);
    const hero = world.join('hero');
    world.accept(hero, HERBS);
    world.place(hero, { x: FIRST.x, z: FIRST.z + 1.5 });
    expect(use(world, hero)).toEqual({ ok: true });
    runTicks(world.sim, DONE);
    expect(pointsOf(world, hero, HERBS)).toEqual({ a: [1] });
    world.place(hero, FIRST);
    expect(use(world, hero)).toEqual({ ok: false, reason: 'not_needed' });
  });

  it('shuts under the hands when the water goes', () => {
    const { world, sea } = shore(TEST_TIDE_MS.flood);
    const hero = world.join('hero');
    world.accept(hero, HERBS);
    world.place(hero, FIRST);
    use(world, hero);
    runTicks(world.sim, 5);
    expect(isUsingQuestObject(world.sim.world, hero)).toBe(true);
    sea.worldMs = TEST_TIDE_MS.falling;
    runTicks(world.sim, 1);
    expect(isUsingQuestObject(world.sim.world, hero)).toBe(false);
    expect(ends(world)).toEqual(['cancelled']);
    expect(pointsOf(world, hero, HERBS)).toEqual({});
  });
});

describe('a contract with use', () => {
  it('counts its places, and with the next one all of them are free again', () => {
    const { world } = shore(TEST_TIDE_MS.flood);
    const hero = world.join('hero');
    const digBoth = () => {
      for (const at of [FIRST, SECOND]) {
        world.place(hero, at);
        expect(use(world, hero)).toEqual({ ok: true });
        runTicks(world.sim, DONE);
      }
      world.place(hero, { x: 51, z: 51 });
    };
    expect(world.accept(hero, DIG, TEST_TRADER_ID)).toEqual({ ok: true });
    digBoth();
    expect(pointsOf(world, hero, DIG)).toEqual({ a: [0, 1] });
    expect(world.turnIn(hero, DIG, TEST_TRADER_ID)).toEqual({ ok: true });
    runTicks(world.sim, 5);
    expect(questLogOf(world.sim.world, hero)?.active.has(DIG)).toBe(false);
    world.run(QUESTS_COMMANDS.dayChanged, null, { day: '2026-12-24' });
    expect(world.accept(hero, DIG, TEST_TRADER_ID)).toEqual({ ok: true });
    expect(pointsOf(world, hero, DIG)).toEqual({});
    digBoth();
    expect(pointsOf(world, hero, DIG)).toEqual({ a: [0, 1] });
  });
});

describe('a lamp', () => {
  const lit = (world: QuestWorld) =>
    lampsIn(contextOf(world.sim), WORLD_TEST_ZONE_ID)[0]?.lit.map(({ point }) => point);

  it('is lit by anybody, without a quest and even with a log nobody has read yet', () => {
    const { world } = shore(TEST_TIDE_MS.ebb);
    const helper = world.spawn('helper', { x: 20, z: 61 });
    expect(use(world, helper, LAMPS)).toEqual({ ok: true });
    runTicks(world.sim, DONE);
    expect(ends(world)).toEqual(['done']);
    expect(lit(world)).toEqual([0]);
    world.place(helper, { x: 40, z: 60 });
    expect(use(world, helper, LAMPS)).toEqual({ ok: false, reason: 'too_far' });
  });

  it('not by a bot, not by somebody a blow has just hit, and a blow ends it', () => {
    const { world } = shore(TEST_TIDE_MS.ebb);
    const helper = world.spawn('helper', { x: 20, z: 61 });
    use(world, helper, LAMPS);
    applyDamage(contextOf(world.sim), helper, 1, null);
    expect(use(world, helper, LAMPS)).toEqual({ ok: false, reason: 'in_combat' });
    expect(ends(world)).toEqual(['attacked']);
    expect(lit(world)).toEqual([]);
    const bot = world.spawn('bot', { x: 26, z: 61 });
    world.sim.world.add(bot, Player, { ...world.sim.world.require(bot, Player), bot: true });
    expect(use(world, bot, LAMPS)).toEqual({ ok: false, reason: 'not_needed' });
  });

  it('is worth a little thanks once the creature it quiets is beaten, only to whoever has no part in that', () => {
    const { world } = shore(TEST_TIDE_MS.flood);
    const { sim } = world;
    const hero = world.spawn('hero', { x: 58, z: 58 });
    const helper = world.spawn('helper', { x: 20, z: 61 });
    const other = world.spawn('other', { x: 26, z: 61 });
    const start = xpOf(world, helper);
    /** Everybody named lights the lamp he stands at. */
    const light = (...who: EntityId[]) => {
      for (const one of who) expect(use(world, one, LAMPS)).toEqual({ ok: true });
      runTicks(sim, DONE);
    };
    /** Who is thanked when `hero` beats one more. */
    const beaten = (others: Parameters<QuestWorld['kill']>[1] = []) => {
      world.log.length = 0;
      world.kill(hero, others);
      runTicks(sim, 1);
      return world.log.flatMap((e) => (e.type === 'quests.lamps_thanked' ? [e.payload] : []));
    };
    expect(beaten()).toEqual([]);
    // One lamp of two quiets nobody.
    light(helper);
    expect(beaten()).toEqual([]);
    expect(xpOf(world, helper)).toBe(start);
    // Each of them lit one, both burned at once.
    runTicks(sim, 60);
    light(helper, other);
    const { xp_share, sp_per_xp } = sim.content.zones[WORLD_TEST_ZONE_ID]!.lamps![0]!.thanks!;
    const xp = Math.max(7, Math.round(sim.content.balance.progression.xp_to_next[0]! * xp_share));
    const thanks = { noticeKey: 'lamp.test.thanks', xp, sp: Math.round(xp * sp_per_xp) };
    expect(beaten()).toEqual([
      { entity: helper, ...thanks },
      { entity: other, ...thanks },
    ]);
    expect(xpOf(world, helper)).toBe(start + xp);
    // For the next one the lamps have to be lit again.
    expect(beaten()).toEqual([]);
    // Too long ago, and whoever has a part in the kill.
    runTicks(sim, 60);
    light(helper, other);
    runTicks(sim, 101);
    expect(beaten()).toEqual([]);
    light(helper, other);
    expect(beaten([{ entity: other, damage: 500 }]).map(({ entity }) => entity)).toEqual([helper]);
  });
});
