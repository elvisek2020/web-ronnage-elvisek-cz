/**
 * R3 (docs/milestones/R3.md §4.1, §4.3, ADR 0093) with every module of the game: a button that is another skill, and what only such skills do.
 * "Given a class with three buttons and an answer that changes some of them, when a button is pressed, then the button keeps the cooldown and
 * the walk, and everything that happens belongs to the new skill."
 */
import type { ContentBundle, Skill, SkillEffect } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EmittedEvent, EntityId, SimEvents } from '../../core';
import {
  contextOf,
  createTestClass,
  createTestContent,
  createTestMap,
  createTestMob,
  createTestSimulation,
  createTestSkill,
  createTestZone,
  runTicks,
  TEST_HAZARD_RULES,
  TEST_MARK_RULES,
  testEffect,
} from '../../testing';
import { BRANCHES_COMMANDS } from '../branches';
import { autoAttackTargetOf, COMBAT_COMMANDS } from '../combat';
import { applyEffect, effectsOf, isStaggered } from '../effects';
import { GroundMark } from '../marks';
import { findPlayerEntity, PRESENCE_COMMANDS } from '../presence';
import { GAME_MODULES } from '../registry';
import { Position } from '../spatial';
import { Mob, SPAWN_COMMANDS } from '../spawn';
import {
  applyDamage,
  Dead,
  exposedDamage,
  Health,
  Mana,
  markInCombat,
  setShield,
  shieldOf,
} from '../vitals';
import {
  castingOf,
  cooldownsOf,
  runesOn,
  SkillMemory,
  SKILLS_COMMANDS,
  SKILLS_ERRORS,
  skillApproachOf,
  useSkill,
} from './index';

const ZONE = 'zone.arena';
const HOME = { x: 30, z: 30 };
const OK = { ok: true };
type Kind<K extends SkillEffect['kind']> = Extract<SkillEffect, { kind: K }>;

// The three buttons of the class, all plain.
const GUARD = createTestSkill({
  id: 'skill.guard',
  target: 'self',
  cooldownS: 10,
  effects: [testEffect.buff([{ stat: 'pdef', factor: 1.2 }], 5)],
});
const BLOW = createTestSkill({
  id: 'skill.blow',
  cooldownS: 6,
  effects: [testEffect.damage(20, 0, 'magic')],
});
const DART = createTestSkill({
  id: 'skill.dart',
  cooldownS: 4,
  rangeM: 12,
  effects: [testEffect.damage(10, 0, 'magic')],
});
const BUTTONS = [GUARD, BLOW, DART];

// Of the creature.
const STOMP = createTestSkill({
  id: 'skill.stomp',
  castTimeS: 2,
  rangeM: 8,
  ground: { shape: { kind: 'circle', r: 5 }, at: 'self' },
  effects: [testEffect.damage(80)],
});

const area = { kind: 'circle' as const, r: 5, max_targets: 2 };
const shield = (power: number, more: Partial<Kind<'shield'>> = {}): SkillEffect => ({
  ...{ kind: 'shield', on: 'target', power, scaling: 0, stat: 'pdef', duration_s: 6 },
  ...more,
});
const ready = (skills: Skill[], if_turned?: number): SkillEffect => ({
  kind: 'ready',
  on: 'target',
  skills: skills.map(({ id }) => id),
  ...(if_turned === undefined ? {} : { if_turned }),
});
/** A skill in the place of a button; level 9 is above everybody here. */
const form = (options: Omit<Parameters<typeof createTestSkill>[0], 'id'>, id = 'skill.form') =>
  createTestSkill({ ...options, id: id as Skill['id'], levelRequired: 9 });

interface Setup {
  /** What the answer `stay` makes of the buttons, in the order of the ranks. */
  forms: readonly (readonly [place: Skill, form: Skill])[];
  /** The same for `go`; default: one button that does nothing new. */
  others?: Setup['forms'];
  mobs?: number;
}

/** Creatures in one spot that do only what the test says, and as many characters as it wants. */
function arena({
  forms,
  others = [[DART, form({ effects: DART.effects }, 'skill.other')]],
  mobs = 1,
}: Setup) {
  const map = createTestMap(
    'map.arena',
    Array.from({ length: 120 }, () => '.'.repeat(120)),
  );
  const mob = createTestMob({
    id: 'mob.brute',
    stats: { hp: 5000, patk: 1, atk_speed: 0.1, move_speed: 4 },
    ai: { type: 'passive', aggro_range: 0, leash_range: 40 },
    skills: [STOMP.id],
  });
  const cls = {
    ...createTestClass({ id: 'class.t', zoneId: ZONE, baseHp: 1000, baseMp: 100 }),
    skills: BUTTONS.map(({ id }) => id),
  };
  const base = createTestContent();
  const branch = (id: 'branch.a' | 'branch.b', ranks: Setup['forms']) => ({
    id,
    name_key: cls.name_key,
    desc_key: cls.name_key,
    ranks: ranks.map(([place, one]) => ({ place: place.id, form: one.id })),
  });
  const content: ContentBundle = createTestContent({
    maps: { [map.id]: map },
    zones: {
      [ZONE]: {
        ...createTestZone({ id: ZONE, spawn: { x: 5, z: 5 }, map }),
        spawns: [{ mob: mob.id, count: mobs, center: HOME, radius: 0 }],
      },
    },
    classes: { [cls.id]: cls },
    mobs: { [mob.id]: mob },
    skills: Object.fromEntries(
      [...BUTTONS, STOMP, ...[...forms, ...others].map(([, one]) => one)].map((s) => [s.id, s]),
    ),
    balance: {
      ...base.balance,
      marks: TEST_MARK_RULES,
      hazards: { ...TEST_HAZARD_RULES },
      combat: { ...base.balance.combat, miss_chance: 0, crit_chance: 0, damage_variance: 0 },
      skills: {
        ...base.balance.skills,
        ...{ gcd_s: 0, miss_chance: 0, magic_crit_chance: 0, heal_variance: 0, mob_use_chance: 0 },
        ...{ approach_max_s: 15, stagger_immune_s: 8 },
      },
      ai: { ...base.balance.ai, wander_radius_m: 0 },
    },
  });
  const sim = createTestSimulation({
    modules: GAME_MODULES,
    content: {
      ...content,
      branches: {
        level: 9,
        classes: { [cls.id]: { stay: branch('branch.a', forms), go: branch('branch.b', others) } },
      },
    },
  });
  const events: EmittedEvent[] = [];
  sim.bus.onAny((event) => events.push(event));
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE } });
  runTicks(sim, 1);
  const { world } = sim;
  const ctx = contextOf(sim);
  const put = (entity: EntityId, dx: number, dz: number) =>
    world.add(entity, Position, { x: HOME.x + dx, z: HOME.z + dz, heading: 0 });
  const order = (type: string, actor: EntityId | null, payload: unknown) => {
    sim.enqueue({ type, actor, payload });
    return sim.step().commands.at(-1)?.result;
  };
  const lend = (entity: EntityId, answer: 'stay' | 'go' | null, rank = 3) =>
    expect(order(BRANCHES_COMMANDS.lend, null, { entity, answer, rank })).toEqual(OK);
  const herd = world.query(Mob);
  return {
    ...{ sim, ctx, world, herd, put, order, lend },
    mob: herd[0]!,
    run: (ticks: number) => runTicks(sim, ticks),
    join: (name: string, dx: number, dz: number, more: { answer?: false; bot?: true } = {}) => {
      const payload = {
        ...{ characterId: name, name, classId: cls.id, zoneId: ZONE },
        position: { x: 5, z: 5, heading: 0 },
        ...(more.bot ? { bot: true } : {}),
      };
      order(PRESENCE_COMMANDS.spawn, null, payload);
      const entity = findPlayerEntity(world, name)!;
      put(entity, dx, dz);
      if (more.answer !== false && !more.bot) lend(entity, 'stay');
      return entity;
    },
    of: <K extends keyof SimEvents>(type: K): SimEvents[K][] =>
      events.flatMap((e) => (e.type === type ? [e.payload as SimEvents[K]] : [])),
    /** Presses the button of this skill. */
    press: (entity: EntityId, button: Skill, targetId?: EntityId) =>
      useSkill(ctx, entity, button.id, targetId === undefined ? {} : { targetId }),
    cooldowns: (entity: EntityId) =>
      Object.fromEntries(
        cooldownsOf(world, entity, sim.clock.nowMs).entries.map((e) => [e.skillId, e.remainingMs]),
      ),
    hp: (entity: EntityId) => world.require(entity, Health).hp,
    hurt: (entity: EntityId, dmg: number, source: EntityId | null = null) =>
      applyDamage(ctx, entity, dmg, source),
    /** The creature strikes the ground around itself. */
    stomp: (caster: EntityId, target: EntityId) => {
      expect(useSkill(ctx, caster, STOMP.id, { targetId: target })).toEqual(OK);
      runTicks(sim, 21);
    },
  };
}

describe('a button that is another skill', () => {
  const CAST = form({ mpCost: 7, cooldownS: 9, castTimeS: 1, rangeM: 12, effects: BLOW.effects });

  it('is known and rests as the button, does and tells as the new skill', () => {
    const a = arena({ forms: [[BLOW, CAST]] });
    const hero = a.join('hero', 6, 0);
    // Nobody presses the new skill by its own name, and its level is nobody's business.
    expect(a.press(hero, CAST, a.mob)).toEqual({ ok: false, reason: SKILLS_ERRORS.unknown_skill });
    expect(a.press(hero, BLOW, a.mob)).toEqual(OK);
    expect(a.of('skills.cast_started')).toMatchObject([{ skillId: CAST.id, castMs: 1000 }]);
    expect(castingOf(a.world, hero)?.skillId).toBe(CAST.id);
    a.run(11);
    expect(a.of('skills.used')).toMatchObject([{ skillId: CAST.id, target: a.mob }]);
    expect(a.of('skills.hit')).toMatchObject([{ skillId: CAST.id, dmg: 20 }]);
    expect(a.world.require(hero, Mana).mp).toBe(93);
    expect(a.cooldowns(hero)).toEqual({ [BLOW.id]: 8900 });
    expect(a.press(hero, BLOW, a.mob)).toEqual({ ok: false, reason: SKILLS_ERRORS.cooldown });
  });

  it('walks into the range of the new skill under the name of the button', () => {
    const a = arena({ forms: [[BLOW, CAST]] });
    const hero = a.join('hero', 20, 0);
    const payload = { skillId: BLOW.id, targetId: a.mob, seq: 4 };
    expect(a.order(SKILLS_COMMANDS.use, hero, payload)).toEqual(OK);
    expect(skillApproachOf(a.world, hero)).toEqual({ skillId: BLOW.id, target: a.mob, seq: 4 });
    a.run(40);
    expect(a.of('skills.approach_started')).toMatchObject([{ skillId: BLOW.id, seq: 4 }]);
    expect(a.of('skills.approach_ended')).toMatchObject([{ skillId: BLOW.id, end: 'used' }]);
    expect(a.of('skills.used')).toMatchObject([{ skillId: CAST.id, seq: 4 }]);
    // Not to the two metres of the old one.
    expect(a.world.require(hero, Position).x - HOME.x).toBeGreaterThan(11);
  });

  it('another answer in the middle of a cast: it lands as it began, and the button rests', () => {
    const a = arena({ forms: [[BLOW, CAST]] });
    const hero = a.join('hero', 6, 0);
    a.press(hero, BLOW, a.mob);
    a.lend(hero, null);
    a.run(11);
    expect(a.of('skills.used')).toMatchObject([{ skillId: CAST.id }]);
    expect(Object.keys(a.cooldowns(hero))).toEqual([BLOW.id]);
    // The old skill is back, and the button is not ready any sooner for it.
    expect(a.press(hero, BLOW, a.mob)).toEqual({ ok: false, reason: SKILLS_ERRORS.cooldown });
  });

  it('another answer on the way: the walk ends when its button is another one, else it goes on', () => {
    const a = arena({ forms: [[BLOW, CAST]] });
    const hero = a.join('hero', 20, 0);
    const walkTo = (button: Skill) =>
      a.order(SKILLS_COMMANDS.use, hero, { skillId: button.id, targetId: a.mob, seq: 1 });
    walkTo(BLOW);
    a.lend(hero, null);
    expect(skillApproachOf(a.world, hero)).toBeNull();
    expect(a.of('skills.approach_ended')).toMatchObject([{ skillId: BLOW.id, end: 'cancelled' }]);
    walkTo(DART);
    a.lend(hero, 'stay');
    expect(skillApproachOf(a.world, hero)).toMatchObject({ skillId: DART.id });
  });

  it('a lent answer leaves the cooldowns alone, an own one starts them in full', () => {
    const a = arena({ forms: [[BLOW, CAST]] });
    const hero = a.join('hero', 1, 0, { answer: false });
    a.press(hero, BLOW, a.mob);
    a.lend(hero, 'stay');
    expect(a.cooldowns(hero)).toEqual({ [BLOW.id]: 5900 });
    expect(a.of('skills.readied')).toEqual([]);
    const [before, now] = [null, { answer: 'stay' as const, rank: 1 }];
    a.sim.bus.emit('branches.changed', { entity: hero, cause: 'choose', before, now });
    expect(a.cooldowns(hero)).toEqual({ [BLOW.id]: 9000 });
    expect(a.of('skills.readied')).toEqual([{ entity: hero, skillIds: [BLOW.id] }]);
    // Never shorter than what runs already.
    a.lend(hero, null);
    a.sim.bus.emit('branches.changed', { entity: hero, cause: 'choose', before: now, now: null });
    expect(a.cooldowns(hero)).toEqual({ [BLOW.id]: 8900 });
  });
});

describe('ready', () => {
  it('ends the cooldown of what the player reads on his buttons, of nothing else', () => {
    const CALL = form({ target: 'self', effects: [ready([DART, BLOW, GUARD])] }, 'skill.call');
    const HIT = form({ cooldownS: 30, effects: BLOW.effects }, 'skill.hit');
    const a = arena({
      forms: [
        [GUARD, CALL],
        [BLOW, HIT],
      ],
    });
    const hero = a.join('hero', 1, 0);
    a.press(hero, BLOW, a.mob);
    a.press(hero, GUARD);
    // The blow is another skill now, so nobody asked for that button; the dart was ready anyway.
    expect(a.of('skills.readied')).toEqual([]);
    expect(a.cooldowns(hero)).toEqual({ [BLOW.id]: 30_000 });
    a.press(hero, DART, a.mob);
    a.press(hero, GUARD);
    expect(a.of('skills.readied')).toEqual([{ entity: hero, skillIds: [DART.id] }]);
    expect(a.press(hero, DART, a.mob)).toEqual(OK);
  });

  it('with `if_turned` only when the taunt before it turned so many', () => {
    const CALL = form({
      target: 'self',
      effects: [{ kind: 'taunt', on: 'target', radius_m: 6, max_targets: 4 }, ready([DART], 3)],
    });
    for (const mobs of [2, 3]) {
      const a = arena({ forms: [[GUARD, CALL]], mobs });
      const hero = a.join('hero', 1, 0);
      a.press(hero, DART, a.mob);
      a.press(hero, GUARD);
      a.run(1);
      expect(a.herd.map((one) => autoAttackTargetOf(a.world, one))).toEqual(a.herd.map(() => hero));
      expect(a.of('skills.readied')).toHaveLength(mobs === 3 ? 1 : 0);
    }
  });

  const WOUND = form({
    cooldownS: 20,
    effects: [
      { ...(testEffect.dot(5, 6, 1) as Kind<'dot'>), on_end: { ready: ['skill.form', DART.id] } },
    ],
  });
  const stagger = (a: ReturnType<typeof arena>, source: EntityId) =>
    applyEffect(a.ctx, a.mob, {
      ...{ skillId: 'skill.web', index: 0, kind: 'debuff', source, durationMs: 1000 },
      ...{ modifiers: [], root: false, stagger: true, perTick: 0, ticks: 0, intervalMs: 0 },
    });

  it('a wound gives the buttons back when the wounded one falls', () => {
    const a = arena({ forms: [[BLOW, WOUND]] });
    const hero = a.join('hero', 1, 0);
    a.press(hero, BLOW, a.mob);
    a.press(hero, DART, a.mob);
    a.run(10);
    expect(a.of('skills.readied')).toEqual([]);
    a.hurt(a.mob, 9999, hero);
    expect(a.of('effects.bearer_down')).toMatchObject([{ source: hero, how: 'died' }]);
    expect(a.of('skills.readied')).toEqual([{ entity: hero, skillIds: [BLOW.id, DART.id] }]);
    expect(a.cooldowns(hero)).toEqual({});
  });

  it('or is staggered, once for every wound, and never after it has closed', () => {
    const a = arena({ forms: [[BLOW, WOUND]] });
    const hero = a.join('hero', 1, 0);
    a.press(hero, BLOW, a.mob);
    a.run(5);
    expect(stagger(a, hero)).toBe(true);
    expect(a.of('skills.readied')).toHaveLength(1);
    // It bleeds on, and says no more.
    expect(effectsOf(a.world, a.mob).map(({ kind }) => kind)).toContain('dot');
    a.hurt(a.mob, 1, hero);
    a.press(hero, DART, a.mob);
    a.run(80);
    a.press(hero, BLOW, a.mob);
    a.run(65);
    expect(stagger(a, hero)).toBe(true);
    a.hurt(a.mob, 9999, hero);
    expect(a.of('skills.readied')).toHaveLength(1);
  });

  it('a wound of somebody who is gone or has another answer by then gives nothing', () => {
    const a = arena({ forms: [[BLOW, WOUND]] });
    const [hero, friend] = [a.join('hero', 1, 0), a.join('friend', 0, 1)];
    a.press(hero, BLOW, a.mob);
    a.lend(hero, null);
    a.press(friend, DART, a.mob);
    expect(() => a.hurt(a.mob, 9999, friend)).not.toThrow();
    expect(a.of('skills.readied')).toEqual([]);
  });
});

describe('a shield around the caster that holds marks', () => {
  const BRACE = form({
    target: 'self',
    cooldownS: 5,
    effects: [shield(100, { area, holds: { stagger_s: 1.5 } })],
  });

  it('covers the caster and its nearest people, bots of the server last', () => {
    const a = arena({ forms: [[GUARD, BRACE]] });
    const hero = a.join('hero', 0, 0);
    const [bot, near, far, away] = [
      a.join('bot', 0.5, 0, { bot: true }),
      a.join('near', 1, 0),
      a.join('far', 4, 0),
      a.join('away', 6, 0),
    ];
    a.press(hero, GUARD);
    const points = [hero, near, far, bot, away].map((one) => shieldOf(a.sim, one).shield);
    expect(points).toEqual([100, 100, 100, 0, 0]);
    expect(a.of('skills.helped')).toEqual(
      [near, far].map((dst) => ({ src: hero, dst, skillId: BRACE.id })),
    );
  });

  it('takes a whole mark: whoever laid it staggers, and does not strike', () => {
    const a = arena({ forms: [[GUARD, BRACE]] });
    const hero = a.join('hero', 1, 0);
    a.hurt(a.mob, 1, hero);
    a.press(hero, GUARD);
    a.stomp(a.mob, hero);
    expect(a.of('skills.hit').at(-1)).toMatchObject({
      dst: hero,
      dmg: 0,
      absorbed: 67,
      mark: true,
    });
    expect(isStaggered(a.world, a.mob)).toBe(true);
    expect(effectsOf(a.world, a.mob)).toMatchObject([{ skillId: BRACE.id, durationMs: 1500 }]);
    // It goes on with the same enemy afterwards.
    expect(autoAttackTargetOf(a.world, a.mob)).toBe(hero);
    // The second one in eight seconds is only held.
    a.run(40);
    a.press(hero, GUARD);
    a.stomp(a.mob, hero);
    expect(a.hp(hero)).toBeGreaterThanOrEqual(998);
    expect(isStaggered(a.world, a.mob)).toBe(false);
  });

  it('so it is when it saved only a friend, but not when something got through, nor for a plain blow', () => {
    const a = arena({ forms: [[GUARD, BRACE]] });
    const [hero, friend] = [a.join('hero', 5.8, 0), a.join('friend', 1, 0)];
    a.hurt(a.mob, 1, friend);
    a.press(hero, GUARD);
    a.hurt(friend, 20, a.mob);
    expect(isStaggered(a.world, a.mob)).toBe(false);
    a.stomp(a.mob, friend);
    expect(a.of('skills.hit').map(({ dst }) => dst)).toEqual([friend]);
    expect(effectsOf(a.world, a.mob)).toMatchObject([{ source: hero }]);

    const b = arena({ forms: [[GUARD, BRACE]] });
    const alone = b.join('hero', 1, 0);
    b.hurt(b.mob, 1, alone);
    b.press(alone, GUARD);
    b.hurt(alone, 60, b.mob);
    b.stomp(b.mob, alone);
    expect(b.of('skills.hit').at(-1)).toMatchObject({ dmg: 27, absorbed: 40 });
    expect(isStaggered(b.world, b.mob)).toBe(false);
  });

  it('any other shield holds nothing', () => {
    const a = arena({ forms: [[GUARD, form({ target: 'self', effects: [shield(100)] })]] });
    const hero = a.join('hero', 1, 0);
    a.hurt(a.mob, 1, hero);
    a.press(hero, GUARD);
    a.stomp(a.mob, hero);
    expect(a.of('skills.hit').at(-1)).toMatchObject({ dmg: 0, absorbed: 67 });
    expect(isStaggered(a.world, a.mob)).toBe(false);
  });
});

describe('a blow that gives back what the shield took', () => {
  const BACK = form({
    target: 'self',
    effects: [
      {
        ...(testEffect.damage(10) as Kind<'damage'>),
        area: { kind: 'circle', r: 4, max_targets: 4 },
        per_absorbed: { within_s: 6, cap: 60 },
      },
    ],
  });

  it('adds it to the power of every blow of one use, within the time and up to the cap, once', () => {
    const a = arena({ forms: [[GUARD, BACK]], mobs: 2 });
    const hero = a.join('hero', 1, 0);
    for (const one of a.herd) a.hurt(one, 1, hero);
    const strike = () => {
      const from = a.of('skills.hit').length;
      expect(a.press(hero, GUARD)).toEqual(OK);
      return a
        .of('skills.hit')
        .slice(from)
        .map(({ dmg }) => dmg);
    };
    const plain = strike()[0]!;
    // Lost health is not given back, only what the shield took.
    setShield(a.ctx, hero, 30, 60_000);
    a.hurt(hero, 50, a.mob);
    expect(strike()).toEqual([4 * plain, 4 * plain]);
    expect(strike()).toEqual([plain, plain]);
    setShield(a.ctx, hero, 500, 60_000);
    a.hurt(hero, 200, a.mob);
    expect(strike()[0]).toBe(64); // (10 + 60) through the defence of the creature

    a.hurt(hero, 300, a.mob); // the rest of the shield, too long ago
    a.run(61);
    expect(strike()[0]).toBe(plain);
  });

  it('nobody without such a button remembers anything', () => {
    const a = arena({ forms: [[GUARD, BACK]] });
    const [hero, other] = [a.join('hero', 1, 0), a.join('other', 0, 1, { answer: false })];
    for (const one of [hero, other]) {
      setShield(a.ctx, one, 30, 60_000);
      a.hurt(one, 10, a.mob);
      a.press(one, BLOW, a.mob);
    }
    expect(a.world.query(SkillMemory)).toEqual([hero]);
    a.hurt(hero, 9999, a.mob);
    expect(a.world.query(SkillMemory)).toEqual([]);
  });
});

describe('a blow that counts runes', () => {
  const BOLT = form({
    rangeM: 12,
    effects: [
      {
        ...(testEffect.damage(20, 0, 'magic') as Kind<'damage'>),
        per_rune: { within_s: 8, share: 0.5, max: 3 },
      },
    ],
  });
  const rule = { within_s: 8, max: 3 };

  it('every other skill that hit this enemy by magic makes it harder, then they are used up', () => {
    const a = arena({ forms: [[GUARD, BOLT]] });
    const hero = a.join('hero', 1, 0);
    const bolt = () => {
      expect(a.press(hero, GUARD, a.mob)).toEqual(OK);
      return a.of('skills.hit').at(-1)?.dmg;
    };
    expect(bolt()).toBe(20);
    a.press(hero, DART, a.mob);
    expect(bolt()).toBe(30);
    expect(bolt()).toBe(20);
    a.run(61);
    a.press(hero, DART, a.mob);
    a.press(hero, BLOW, a.mob);
    expect(runesOn(a.sim, hero, a.mob, rule)).toBe(2);
    expect(runesOn(a.sim, hero, a.mob, { ...rule, max: 1 })).toBe(1);
    a.run(41);
    // The same one again is no second rune, only a younger one.
    a.press(hero, DART, a.mob);
    expect(runesOn(a.sim, hero, a.mob, rule)).toBe(2);
    a.run(41);
    expect(runesOn(a.sim, hero, a.mob, rule)).toBe(1);
    expect(bolt()).toBe(30);
  });

  it('a hit on somebody else begins to count anew', () => {
    const a = arena({ forms: [[GUARD, BOLT]], mobs: 2 });
    const [first, second] = a.herd as [EntityId, EntityId];
    const hero = a.join('hero', 1, 0);
    a.press(hero, DART, first);
    a.press(hero, BLOW, second);
    expect(runesOn(a.sim, hero, first, rule)).toBe(0);
    expect(runesOn(a.sim, hero, second, rule)).toBe(1);
  });

  it('a blow that jumps on counts for the enemy it was thrown at, whomever it finds behind him', () => {
    const CHAIN = form(
      {
        rangeM: 12,
        effects: [
          {
            ...(testEffect.damage(10, 0, 'magic') as Kind<'damage'>),
            jump: { range_m: 8, shares: [0.7, 0.5] },
          },
        ],
      },
      'skill.chain',
    );
    const a = arena({
      forms: [
        [GUARD, BOLT],
        [BLOW, CHAIN],
      ],
      mobs: 3,
    });
    const [first, second, third] = a.herd as [EntityId, EntityId, EntityId];
    const hero = a.join('hero', 1, 0);
    for (const one of [second, third]) a.hurt(one, 1, hero);
    for (const one of a.herd) a.order(COMBAT_COMMANDS.attack, one, { entityId: hero });
    a.press(hero, DART, second);
    a.press(hero, BLOW, second);
    expect(a.of('skills.hit').filter(({ skillId }) => skillId === CHAIN.id)).toHaveLength(3);
    expect(runesOn(a.sim, hero, second, rule)).toBe(2);
    expect(a.press(hero, GUARD, second)).toEqual(OK);
    expect(a.of('skills.hit').at(-1)).toMatchObject({ dst: second, dmg: 40 });
    // Thrown at somebody else it begins to count anew, as every blow does.
    a.run(61);
    a.press(hero, DART, first);
    a.press(hero, BLOW, third);
    expect([first, second, third].map((one) => runesOn(a.sim, hero, one, rule))).toEqual([0, 0, 1]);
  });

  it('a mark on the ground counts where he strikes, and does not lead him to somebody else', () => {
    const FIELD = form(
      {
        ...{ castTimeS: 0.5, rangeM: 12 },
        ground: { shape: { kind: 'circle', r: 3 }, at: 'target' },
        effects: [testEffect.damage(1, 0, 'magic')],
      },
      'skill.field',
    );
    const a = arena({
      forms: [
        [GUARD, BOLT],
        [BLOW, FIELD],
      ],
      mobs: 2,
    });
    const [first, second] = a.herd as [EntityId, EntityId];
    const hero = a.join('hero', 1, 0);
    a.press(hero, DART, first);
    a.press(hero, BLOW, second);
    a.run(6);
    expect(a.of('skills.hit').filter(({ mark }) => mark)).toHaveLength(2);
    expect(runesOn(a.sim, hero, first, rule)).toBe(2);
    expect(runesOn(a.sim, hero, second, rule)).toBe(0);
  });
});

describe('light, mana and pain', () => {
  const LIGHT = form({
    target: 'self',
    castTimeS: 1,
    ground: {
      ...{ shape: { kind: 'circle', r: 5 }, at: 'self', pulses: 3, every_s: 2 },
      ...{ max_targets: 2, friends: true },
    },
    effects: [
      shield(40, { duration_s: 2.3 }),
      { kind: 'mana', on: 'target', power: 3 },
      testEffect.heal(6),
    ],
  });

  it('a light reaches the caster and his people in it with every pulse, and strikes nobody', () => {
    const a = arena({ forms: [[GUARD, LIGHT]] });
    const hero = a.join('hero', 0, 0);
    const [bot, near, far, away] = [
      a.join('bot', 0.5, 0, { bot: true }),
      a.join('near', 1, 0),
      a.join('far', 4, 0),
      a.join('away', 7, 0),
    ];
    const all = [hero, near, far, bot, away];
    for (const one of all) {
      a.hurt(one, 100);
      a.world.add(one, Mana, { mp: 10, maxMp: 100 });
    }
    a.press(hero, GUARD);
    a.run(11);
    const state = () =>
      all.map((one) => [
        a.hp(one) - 900,
        a.world.require(one, Mana).mp - 10,
        shieldOf(a.sim, one).shield,
      ]);
    const [lit, dark] = [
      [6, 3, 40],
      [0, 0, 0],
    ];
    expect(state()).toEqual([lit, lit, lit, dark, dark]);
    expect(a.of('skills.hit')).toEqual([]);
    expect(a.world.require(a.mob, Health).hp).toBe(5000);
    expect(autoAttackTargetOf(a.world, a.mob)).toBeNull();
    // He leaves his own light, somebody else comes in: the light stays where it is.
    a.put(hero, 8, 0);
    a.put(away, 2, 0);
    a.put(near, -9, 0);
    a.run(20);
    expect(state().map(([hp]) => hp)).toEqual([6, 6, 12, 0, 6]);
    a.run(20);
    expect(state().map(([hp]) => hp)).toEqual([6, 6, 18, 0, 12]);
    expect(a.world.query(GroundMark)).toEqual([]);
    expect(a.of('skills.helped').map(({ dst }) => dst)).toEqual([near, far, far, away, far, away]);
  });

  it('it is gone with whoever lit it', () => {
    const a = arena({ forms: [[GUARD, LIGHT]] });
    const hero = a.join('hero', 0, 0);
    a.press(hero, GUARD);
    a.run(12);
    expect(a.world.query(GroundMark)).toHaveLength(1);
    a.hurt(hero, 9999, a.mob);
    expect(a.world.query(GroundMark)).toEqual([]);
  });

  it('every blow takes more from whoever gives all he has, until it is over or he falls', () => {
    const ALL_IN = form({
      target: 'self',
      effects: [{ kind: 'exposed', on: 'target', takes: 1.5, duration_s: 8 }],
    });
    const a = arena({ forms: [[GUARD, ALL_IN]] });
    const hero = a.join('hero', 1, 0);
    a.hurt(a.mob, 1, hero);
    a.press(hero, GUARD);
    expect(exposedDamage(a.sim, hero, 100)).toBe(150);
    a.stomp(a.mob, hero);
    expect(a.of('skills.hit').at(-1)?.dmg).toBe(101);
    a.run(60);
    expect(exposedDamage(a.sim, hero, 100)).toBe(100);
    a.press(hero, GUARD);
    a.hurt(hero, 9999, a.mob);
    expect(a.world.has(hero, Dead)).toBe(true);
    expect(exposedDamage(a.sim, hero, 100)).toBe(100);
  });
});

describe('a shield that finds whoever needs it (`ally: weakest`)', () => {
  const LEND: Skill = {
    ...form({ target: 'ally', rangeM: 10, effects: [shield(40)] }),
    ally: 'weakest',
  };

  it('the smallest share of health of those who fight, whoever is selected', () => {
    const a = arena({ forms: [[GUARD, LEND]] });
    const hero = a.join('hero', 0, 0);
    const [weak, hurt, idle, bot, far] = [
      a.join('weak', 2, 0),
      a.join('hurt', 1, 0),
      a.join('idle', 3, 0),
      a.join('bot', 1, 1, { bot: true }),
      a.join('far', 11, 0),
    ];
    const lent = (target: EntityId = hurt) => {
      expect(a.press(hero, GUARD, target)).toEqual(OK);
      return a.of('skills.used').at(-1)?.target;
    };
    // Nobody fights: himself, though others are worse off.
    a.world.add(idle, Health, { hp: 100, maxHp: 1000 });
    expect(lent()).toBe(hero);
    for (const one of [hero, weak, hurt, bot, far]) markInCombat(a.ctx, one, a.mob);
    a.hurt(weak, 500, a.mob);
    a.hurt(hurt, 300, a.mob);
    a.hurt(bot, 800, a.mob);
    a.hurt(far, 800, a.mob);
    expect(lent()).toBe(weak);
    expect(shieldOf(a.sim, weak).shield).toBe(40);
    // The one selected counts for nothing, not even an enemy.
    expect(lent(a.mob)).toBe(weak);
    a.hurt(weak, 9999, a.mob);
    expect(lent()).toBe(hurt);
    // Alike (his first one took 40 of it): himself.
    a.hurt(hero, 340, a.mob);
    expect(lent()).toBe(hero);
  });
});

it('the hands of a player: what he presses in a fight still comes from the button', () => {
  // The attack a run or a cast stopped goes on, with the ids of both skills in between.
  const CAST = form({ castTimeS: 0.5, rangeM: 12, cooldownS: 3, effects: BLOW.effects });
  const a = arena({ forms: [[BLOW, CAST]] });
  const hero = a.join('hero', 1.5, 0);
  a.order(COMBAT_COMMANDS.attack, hero, { entityId: a.mob });
  a.press(hero, BLOW, a.mob);
  expect(autoAttackTargetOf(a.world, hero)).toBeNull();
  a.run(6);
  expect(autoAttackTargetOf(a.world, hero)).toBe(a.mob);
});
