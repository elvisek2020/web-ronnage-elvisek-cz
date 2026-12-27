/** P3 (docs/milestones/T2.md §4.2): given a creature with `fighters`, when friends join, fall or leave, then every blow takes less, for as long as they fight. */
import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../core';
import {
  contextOf,
  createTestClass,
  createTestContent,
  createTestMob,
  createTestSimulation,
  createTestSkill,
  createTestZone,
  eventLog,
  runTicks,
  testEffect,
} from '../../testing';
import { COMBAT_COMMANDS } from '../combat';
import { DamageTally } from '../loot';
import { findPlayerEntity, PRESENCE_COMMANDS } from '../presence';
import { GAME_MODULES } from '../registry';
import { useSkill } from '../skills';
import { Position } from '../spatial';
import { spawnMobAt } from '../spawn';
import { applyDamage, Health, lethalHit, setOneHit } from '../vitals';
import { fightersOf } from './index';

const ZONE = 'zone.test_dvorek';
const AT = { x: 50, z: 50 };
const PLAIN = createTestMob({ id: 'mob.test_plain', stats: { hp: 10_000, patk: 1 } });
const STRONG = {
  ...createTestMob({
    id: 'mob.test_strong',
    stats: { hp: 10_000, patk: 1 },
    ai: { type: 'passive', aggro_range: 0 },
  }),
  fighters: { by_level: { 5: 0.5, 8: 1 }, max: 3, within_m: 20, within_s: 10 },
};
const FAIR = {
  ...STRONG,
  id: 'mob.test_fair' as const,
  fighters: { ...STRONG.fighters, fair_share: 0.4 },
};
const POISON = createTestSkill({ id: 'skill.test_poison', effects: [testEffect.dot(40, 5, 1)] });

function meadow() {
  const zone = createTestZone({ id: ZONE, spawn: AT });
  const cls = createTestClass({
    ...{ id: 'class.test_one' as const, zoneId: ZONE, baseHp: 10_000 },
    skills: [POISON.id],
  });
  const sim = createTestSimulation({
    modules: GAME_MODULES,
    content: createTestContent({
      zones: { [ZONE]: zone },
      classes: { [cls.id]: cls },
      mobs: { [STRONG.id]: STRONG, [PLAIN.id]: PLAIN, [FAIR.id]: FAIR },
      skills: { [POISON.id]: POISON },
    }),
  });
  const ctx = contextOf(sim);
  const mob = (id = STRONG.id): EntityId =>
    spawnMobAt(ctx, { templateId: id, zoneId: ZONE, ...AT }) as EntityId;
  const friend = (id: string, level: number, options: { bot?: true; dx?: number } = {}) => {
    const position = { x: AT.x + (options.dx ?? 1), z: AT.z, heading: 0 };
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        ...{ characterId: id, name: id, classId: cls.id, zoneId: ZONE, position },
        ...{ progress: { level, xp: 0, sp: 0 }, ...(options.bot ? { bot: true } : {}) },
      },
    });
    sim.step();
    return findPlayerEntity(sim.world, id) as EntityId;
  };
  /** What a blow of 100 of this one would take now. */
  const blow = (src: EntityId, dst: EntityId): number =>
    lethalHit(ctx, src, dst, { dmg: 100, crit: false, miss: false }).dmg;
  return { sim, ctx, mob, friend, blow };
}

describe('mob.fighters', () => {
  it('the strongest is free, everybody else adds his share, below the lowest level nothing', () => {
    const { ctx, mob, friend, blow } = meadow();
    const [boss, plain] = [mob(), mob(PLAIN.id)];
    const [ten, five, two, eight] = [10, 5, 2, 8].map((level) => friend(`c${level}`, level)) as [
      EntityId,
      EntityId,
      EntityId,
      EntityId,
    ];
    expect(blow(ten, boss)).toBe(100);
    applyDamage(ctx, boss, 1, two);
    applyDamage(ctx, boss, 1, ten);
    expect(blow(ten, boss)).toBe(100);
    applyDamage(ctx, boss, 1, five);
    expect(blow(two, boss)).toBe(67); // ÷ 1.5, for everybody
    applyDamage(ctx, boss, 1, eight);
    expect(blow(ten, boss)).toBe(40); // ÷ (1 + 1 + 0.5), at most three count
    for (const one of [ten, five, eight]) applyDamage(ctx, plain, 1, one);
    expect(blow(ten, plain)).toBe(100);
    expect(blow(boss, ten)).toBe(100);
  });

  it('counts whoever is alive, near and struck lately, no bot', () => {
    const { sim, ctx, mob, friend, blow } = meadow();
    const boss = mob();
    const [hero, late, bot] = [
      friend('hero', 10),
      friend('late', 8),
      friend('bot', 8, { bot: true }),
    ];
    applyDamage(ctx, boss, 1, hero);
    applyDamage(ctx, boss, 1, bot);
    expect(fightersOf(ctx, boss)).toEqual([hero]);
    applyDamage(ctx, boss, 1, late);
    expect(blow(hero, boss)).toBe(50);
    sim.world.add(late, Position, { x: AT.x + 21, z: AT.z, heading: 0 });
    expect(blow(hero, boss)).toBe(100);
    sim.world.add(late, Position, { x: AT.x + 19, z: AT.z, heading: 0 });
    expect(blow(hero, boss)).toBe(50);
    applyDamage(ctx, late, 1_000_000, boss);
    expect(blow(hero, boss)).toBe(100);
    const other = friend('other', 9);
    applyDamage(ctx, boss, 1, other);
    runTicks(sim, 95);
    applyDamage(ctx, boss, 1, hero);
    expect(blow(hero, boss)).toBe(50);
    runTicks(sim, 10);
    expect(blow(hero, boss)).toBe(100);
  });

  it('strangers who only scratch it make it no tougher, a friend who fights does (security review 2026-12-27, GAP-3)', () => {
    const { sim, ctx, mob, friend, blow } = meadow();
    const boss = mob(FAIR.id);
    const [hero, ...strangers] = ['hero', 'a', 'b', 'c'].map((id) => friend(id, 9)) as [
      EntityId,
      ...EntityId[],
    ];
    for (let round = 0; round < 3; round++) {
      for (const one of strangers) applyDamage(ctx, boss, 30, one);
      for (let i = 0; i < 9; i++) {
        applyDamage(ctx, boss, blow(hero, boss), hero);
        runTicks(sim, 10);
      }
      expect(fightersOf(ctx, boss)).toEqual([hero]);
      expect(blow(hero, boss)).toBe(100);
    }
    // One of them fights now: he counts as soon as he has done his part, and only he.
    const helper = strangers[0] as EntityId;
    for (let i = 0; i < 5; i++) applyDamage(ctx, boss, blow(helper, boss), helper);
    expect(fightersOf(ctx, boss)).toEqual([hero, helper]);
    expect(blow(hero, boss)).toBe(50);
    // Halved blows of both compare as before: he does not fall out because he came later.
    for (let i = 0; i < 9; i++) {
      for (const one of [hero, helper]) applyDamage(ctx, boss, blow(one, boss), one);
      runTicks(sim, 10);
    }
    expect(fightersOf(ctx, boss)).toHaveLength(2);
    // He has had enough: ten seconds later the fight is the hero's own again.
    for (let i = 0; i < 11; i++) {
      applyDamage(ctx, boss, blow(hero, boss), hero);
      runTicks(sim, 10);
    }
    expect(blow(hero, boss)).toBe(100);
  });

  it('no blow becomes 0, and the test mode of staff still needs one', () => {
    const { sim, ctx, mob, friend } = meadow();
    const boss = mob();
    const [a, b, c] = [friend('a', 9), friend('b', 9), friend('c', 9)];
    for (const one of [a, b, c]) applyDamage(ctx, boss, 1, one);
    const hit = (dmg: number) => lethalHit(ctx, a, boss, { dmg, crit: false, miss: false });
    expect(hit(1).dmg).toBe(1);
    expect(hit(0).dmg).toBe(0);
    setOneHit(ctx, a, true);
    expect(hit(1)).toMatchObject({ dmg: sim.world.require(boss, Health).hp, killed: true });
  });

  it('what the events say is what was taken, by blows and by poison, and the loot counts the same', () => {
    const { sim, ctx, mob, friend } = meadow();
    const boss = mob();
    const [a, b] = [friend('a', 9), friend('b', 9)];
    applyDamage(ctx, boss, 1, b);
    expect(useSkill(ctx, a, POISON.id, { targetId: boss })).toEqual({ ok: true });
    sim.enqueue({ type: COMBAT_COMMANDS.attack, actor: a, payload: { entityId: boss, seq: 1 } });
    const log = eventLog(runTicks(sim, 60));
    const blows = log.flatMap((event) =>
      event.type === 'combat.attack_resolved' && event.payload.dst === boss
        ? [event.payload.dmg]
        : [],
    );
    const poison = log.flatMap((event) =>
      event.type === 'effects.ticked' && event.payload.entity === boss
        ? [event.payload.amount]
        : [],
    );
    const told = [...blows, ...poison].reduce((sum, one) => sum + one, 0);
    const { hp, maxHp } = sim.world.require(boss, Health);
    expect(maxHp - hp).toBe(told + 1);
    const tally = sim.world.require(boss, DamageTally).byCharacter;
    expect(tally['a']?.damage).toBe(told);
    expect(poison).toHaveLength(5);
    // Before the first blow of `a` had counted there was one fighter, from then on there are two.
    expect(new Set(poison.slice(1)).size).toBe(1);
    expect(blows.length).toBeGreaterThan(3);
  });
});
