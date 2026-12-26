/**
 * M4.16 (docs/milestones/M4.16.md §10): rewards by the level of the character and the points that let
 * beginners and healers have their part beside strong characters. Test content only.
 */
import type { Invasion } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../core';
import { contextOf, createTestSkill, testEffect } from '../../testing';
import { eventsWorld, QUIET, TEST_EVENTS, TEST_RAID } from '../../testing/events-fixture';
import { eventsOf, MAGE, spawnPlayer, type M5World } from '../../testing/inventory-fixture';
import { PRESENCE_COMMANDS } from '../presence';
import { grantXp } from '../progression';
import { applyDamage, Health } from '../vitals';
import { contributionsOf, EVENTS_COMMANDS, EventMob, eventRunOf } from './index';

const BY_LEVEL: Invasion = {
  ...TEST_RAID,
  contribution: { heal_weight: 1, first_hit_points: 6, support_points: 5 },
  reward: {
    ...TEST_RAID.reward,
    min_share: 0.1,
    threshold_cap: 12,
    by_level: {
      xp_share: 0.1,
      min_xp: 5,
      sp_per_xp: 0.1,
      gold: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    },
    item_chance: 1,
    items: [
      { item: 'item.test_draught', weight: 1, qty: 1, levels: { max: 2 } },
      { item: 'item.test_draught', weight: 1, qty: 2, levels: { min: 3 } },
    ],
  },
};
const MEND = createTestSkill({
  id: 'skill.test_mend',
  target: 'ally',
  rangeM: 10,
  effects: [testEffect.heal(10)],
});

function running(invasion: Invasion = BY_LEVEL): M5World {
  const world = eventsWorld({ events: { ...TEST_EVENTS, invasions: [invasion] } });
  world.sim.content.skills[MEND.id] = MEND;
  world.sim.enqueue({
    type: EVENTS_COMMANDS.start,
    actor: null,
    payload: { eventId: invasion.id },
  });
  while (eventRunOf(world.sim.world)?.phase !== 'running') world.sim.step();
  return world;
}

const mobs = (world: M5World): EntityId[] =>
  world.sim.world.query(EventMob).filter((mob) => (world.sim.world.get(mob, Health)?.hp ?? 0) > 0);
const hit = (world: M5World, mob: EntityId | undefined, dmg: number, source: EntityId): void => {
  applyDamage(contextOf(world.sim), mob ?? 0, dmg, source);
};
/** `killer` fells every mob until the raid is won. */
function win(world: M5World, killer: EntityId): void {
  for (let i = 0; i < 2000 && eventRunOf(world.sim.world)?.phase === 'running'; i++) {
    for (const mob of mobs(world)) hit(world, mob, 10_000, killer);
    world.sim.step();
  }
}
const support = (world: M5World, entity: EntityId, target: EntityId, skillId: string = MEND.id) =>
  contextOf(world.sim).bus.emit('skills.used', { entity, skillId, target, seq: 0 });
const pointsOf = (world: M5World): Record<string, number> =>
  Object.fromEntries(contributionsOf(world.sim.world).map((c) => [c.characterId, c.points]));
const plansOf = (world: M5World) => eventsOf(world.log, 'events.rewards_planned')[0]?.rewards ?? [];

describe('events: rewards by level (M4.16)', () => {
  it('XP, SP, gold and items follow each character; the level at the end counts', () => {
    const world = running();
    const low = spawnPlayer(world, 'char-low', { ...QUIET, level: 1 });
    const high = spawnPlayer(world, 'char-high', { ...QUIET, level: 5, classId: MAGE });
    const { xp_to_next: next } = world.sim.content.balance.progression;
    for (const mob of mobs(world)) hit(world, mob, 1, low);
    grantXp(contextOf(world.sim), low, next[0] ?? 0, 0, null); // level 2 during the fight
    win(world, high);
    expect(plansOf(world)).toMatchObject([
      {
        characterId: 'char-high',
        xp: Math.round((next[4] ?? 0) * 0.1),
        currency: 5,
        items: [{ itemId: 'item.test_draught', qty: 2 }],
      },
      {
        characterId: 'char-low',
        xp: Math.max(5, Math.round((next[1] ?? 0) * 0.1)),
        currency: 2,
        items: [{ itemId: 'item.test_draught', qty: 1 }],
      },
    ]);
    world.sim.step();
    world.sim.step();
    expect(
      eventsOf(world.log, 'events.reward_delivered').map((d) => [d.characterId, d.currency]),
    ).toEqual([
      ['char-high', 5],
      ['char-low', 2],
    ]);
  });

  it('one who is away gets the reward of the level it fought with', () => {
    const world = running();
    const gone = spawnPlayer(world, 'char-gone', { ...QUIET, level: 4 });
    const high = spawnPlayer(world, 'char-high', { ...QUIET, level: 9 });
    for (const mob of mobs(world)) hit(world, mob, 2, gone);
    world.sim.enqueue({
      type: PRESENCE_COMMANDS.despawn,
      actor: null,
      payload: { characterId: 'char-gone' },
    });
    world.sim.step();
    win(world, high);
    expect(plansOf(world).find((plan) => plan.characterId === 'char-gone')?.currency).toBe(4);
  });
});

describe('events: contribution of beginners and healers (M4.16)', () => {
  it('the first hit on each mob counts extra, once per character', () => {
    const world = running();
    const a = spawnPlayer(world, 'char-a', QUIET);
    const b = spawnPlayer(world, 'char-b', QUIET);
    const [first, second] = mobs(world);
    hit(world, first, 2, a);
    hit(world, first, 2, a);
    hit(world, second, 2, a);
    hit(world, first, 3, b);
    expect(pointsOf(world)).toEqual({ 'char-a': 2 + 2 + 2 + 6 + 6, 'char-b': 3 + 6 });
  });

  it('an ally skill on a fighting player counts once per patient and wave', () => {
    const world = running();
    const fighter = spawnPlayer(world, 'char-fighter', QUIET);
    const healer = spawnPlayer(world, 'char-healer', QUIET);
    const idle = spawnPlayer(world, 'char-idle', QUIET);
    support(world, healer, fighter); // has not fought yet
    for (const mob of mobs(world)) hit(world, mob, 1, fighter);
    support(world, healer, healer);
    support(world, healer, idle);
    support(world, healer, fighter, 'skill.test_unknown');
    expect(pointsOf(world)['char-healer']).toBeUndefined();
    support(world, healer, fighter);
    support(world, healer, fighter);
    expect(pointsOf(world)['char-healer']).toBe(5);
    // The next wave.
    for (const mob of mobs(world)) hit(world, mob, 10_000, fighter);
    while ((eventRunOf(world.sim.world)?.wave ?? 0) < 2) world.sim.step();
    support(world, healer, fighter);
    expect(pointsOf(world)['char-healer']).toBe(10);
  });

  it('R3: a shield or a light of a branch around the helper counts like a skill on each of them', () => {
    const world = running();
    const [one, two, helper, idle] = ['one', 'two', 'helper', 'idle'].map((name) =>
      spawnPlayer(world, `char-${name}`, QUIET),
    ) as [EntityId, EntityId, EntityId, EntityId];
    for (const mob of mobs(world)) for (const source of [one, two]) hit(world, mob, 1, source);
    const reach = (...friends: EntityId[]) => {
      for (const dst of friends) {
        contextOf(world.sim).bus.emit('skills.helped', { src: helper, dst, skillId: 'skill.any' });
      }
    };
    reach(one, idle);
    expect(pointsOf(world)['char-helper']).toBe(5);
    // The next pulse, and a skill on one of them: each friend once in a wave, however he was helped.
    reach(one, two);
    support(world, helper, one);
    expect(pointsOf(world)['char-helper']).toBe(10);
  });

  it('nobody needs more than threshold_cap', () => {
    const world = running();
    const strong = spawnPlayer(world, 'char-strong', QUIET);
    const small = spawnPlayer(world, 'char-small', QUIET);
    const watcher = spawnPlayer(world, 'char-watcher', QUIET);
    const [first, second] = mobs(world);
    hit(world, first, 1, small);
    // „You have earned it“ is only said once nobody can take it back.
    expect(contributionsOf(world.sim.world)).toMatchObject([{ points: 7, eligible: false }]);
    hit(world, second, 1, small); // 14 points of about 260, 10 % would be 26
    expect(contributionsOf(world.sim.world)).toMatchObject([{ points: 14, eligible: true }]);
    hit(world, first, 1, watcher); // 7 points
    win(world, strong);
    expect(plansOf(world).map((plan) => plan.characterId)).toEqual(['char-small', 'char-strong']);
  });
});
