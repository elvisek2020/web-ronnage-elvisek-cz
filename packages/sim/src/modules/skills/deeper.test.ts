/**
 * P6 (docs/milestones/P6.md §3) with every module of the game: the twelve words of the ranks IV to VI. "Given a button with a rule, when what the rule
 * waits for happens, then exactly that follows, to ordinary creatures, once; and without the rule everything is as it was."
 */
import type { BranchRule, ContentBundle, Skill, SkillEffect } from '@ronnage/content-schema';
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
import { startAutoAttack, stopAutoAttack, SwingTimer } from '../combat';
import { applyEffect, effectsOf, isStaggered } from '../effects';
import { GroundMark } from '../marks';
import { findPlayerEntity, PRESENCE_COMMANDS, Private } from '../presence';
import { GAME_MODULES } from '../registry';
import { Position } from '../spatial';
import { Mob, SPAWN_COMMANDS } from '../spawn';
import { applyDamage, exposedDamage, Health, isInCombat, setShield, shieldOf } from '../vitals';
import { castingOf, cooldownsOf, runesOn, useSkill } from './index';

const ZONE = 'zone.arena';
const HOME = { x: 40, z: 40 };
const OK = { ok: true };
type Kind<K extends SkillEffect['kind']> = Extract<SkillEffect, { kind: K }>;

const button = (id: `skill.${string}`) =>
  createTestSkill({ id, cooldownS: 5, rangeM: 12, effects: [testEffect.damage(10, 0, 'magic')] });
const [FIRST, SECOND, THIRD] = [
  button('skill.first'),
  button('skill.second'),
  button('skill.third'),
];
const BUTTONS = [FIRST, SECOND, THIRD];

// Of the creatures: a cast that can be broken, one that cannot, and a blow that needs no cast.
const gold = createTestSkill({
  id: 'skill.gold',
  ...{ castTimeS: 3, rangeM: 20, interruptible: true, effects: [testEffect.damage(1)] },
});
const grey = createTestSkill({
  id: 'skill.grey',
  ...{ castTimeS: 2, rangeM: 20, effects: [testEffect.damage(80)] },
  ground: { shape: { kind: 'circle', r: 3 }, at: 'target' },
});
const slap = createTestSkill({
  id: 'skill.slap',
  ...{ rangeM: 20, effects: [testEffect.damage(20)] },
});

const shield = (power: number, more: Partial<Kind<'shield'>> = {}): SkillEffect => ({
  ...{ kind: 'shield', on: 'target', power, scaling: 0, stat: 'pdef', duration_s: 6 },
  ...more,
});
const form = (
  n: 1 | 2 | 3,
  options: Omit<Parameters<typeof createTestSkill>[0], 'id'>,
  more: Partial<Skill> = {},
): Skill => ({
  ...createTestSkill({ ...options, id: `skill.form_${n}`, levelRequired: 9 }),
  ...more,
});

interface Setup {
  /** What the buttons are and which rule each has; without a rule one that waits for something that never happens. */
  buttons: readonly (readonly [form: Skill, rule?: BranchRule])[];
  mobs?: number;
  /** Rows of the map, default open ground. */
  wallAtX?: number;
}
const IDLE: BranchRule = { kind: 'fallen_renews', most_s: 30 };

/** Creatures that do only what the test says, one strong one far away among them, and as many characters as it wants. */
function arena({ buttons, mobs = 1, wallAtX }: Setup) {
  const row = Array.from({ length: 160 }, (_, i) => (i === (wallAtX ?? -1) * 2 ? '#' : '.'));
  const map = createTestMap(
    'map.arena',
    Array.from({ length: 160 }, () => row.join('')),
  );
  const mob = (id: 'mob.brute' | 'mob.chief', rank: 'normal' | 'rare') =>
    createTestMob({
      ...{ id, rank },
      stats: { hp: 5000, patk: 40, atk_speed: 1, move_speed: 4 },
      ai: { type: 'passive', aggro_range: 0, leash_range: 60 },
      skills: [gold.id, grey.id, slap.id],
    });
  const [brute, chief] = [mob('mob.brute', 'normal'), mob('mob.chief', 'rare')];
  const cls = {
    ...createTestClass({ id: 'class.t', zoneId: ZONE, baseHp: 1000, baseMp: 100 }),
    skills: BUTTONS.map(({ id }) => id),
  };
  const base = createTestContent();
  const all = BUTTONS.map((place, i) => ({
    ...{ place, one: buttons[i]?.[0] ?? { ...place, id: `skill.plain_${i}` as Skill['id'] } },
    rule: buttons[i]?.[1] ?? IDLE,
  }));
  const names = { name_key: cls.name_key, desc_key: cls.name_key };
  const branch = {
    ...names,
    ranks: all.map(({ place, one }) => ({ place: place.id, form: one.id })),
    deeper: all.map(({ one, rule }) => ({ ...names, form: one.id, level: 10, sp: 1, rule })),
  };
  const spawn = { center: HOME, radius: 0 };
  const content: ContentBundle = createTestContent({
    maps: { [map.id]: map },
    zones: {
      [ZONE]: {
        ...createTestZone({ id: ZONE, spawn: { x: 5, z: 5 }, map }),
        spawns: [
          { mob: brute.id, count: mobs, ...spawn },
          { mob: chief.id, count: 1, center: { x: 70, z: 70 }, radius: 0 },
        ],
      },
    },
    classes: { [cls.id]: cls },
    mobs: { [brute.id]: brute, [chief.id]: chief },
    skills: Object.fromEntries(
      [...BUTTONS, gold, grey, slap, ...all.map(({ one }) => one)].map((s) => [s.id, s]),
    ),
    balance: {
      ...base.balance,
      ...{ marks: TEST_MARK_RULES, hazards: { ...TEST_HAZARD_RULES } },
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
        ...{ level: 9, open_ranks: 3 },
        classes: {
          [cls.id]: { stay: { id: 'branch.a', ...branch }, go: { id: 'branch.b', ...branch } },
        },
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
  const order = (type: string, payload: unknown) => {
    sim.enqueue({ type, actor: null, payload });
    expect(sim.step().commands.at(-1)?.result).toEqual(OK);
  };
  const lend = (entity: EntityId, answer: 'stay' | null, rank = 6) =>
    order(BRANCHES_COMMANDS.lend, { entity, answer, rank });
  const everybody = world.query(Mob);
  const isChief = (one: EntityId) => world.require(one, Mob).templateId === chief.id;
  const hit = (entity: EntityId, dmg: number, source: EntityId | null) =>
    applyDamage(ctx, entity, dmg, source);
  const use = (caster: EntityId, skill: Skill, targetId?: EntityId) =>
    useSkill(ctx, caster, skill.id, targetId === undefined ? {} : { targetId });
  return {
    ...{ sim, ctx, world, put, lend, hit, use },
    herd: everybody.filter((one) => !isChief(one)),
    chief: everybody.find(isChief)!,
    run: (ticks: number) => runTicks(sim, ticks),
    join: (name: string, dx: number, dz: number, more: { rank?: number; bot?: true } = {}) => {
      order(PRESENCE_COMMANDS.spawn, {
        ...{ characterId: name, name, classId: cls.id, zoneId: ZONE },
        position: { x: 5, z: 5, heading: 0 },
        ...(more.bot ? { bot: true } : {}),
      });
      const entity = findPlayerEntity(world, name)!;
      put(entity, dx, dz);
      if (!more.bot && more.rank !== 0) lend(entity, 'stay', more.rank);
      return entity;
    },
    of: <K extends keyof SimEvents>(type: K): SimEvents[K][] =>
      events.flatMap((e) => (e.type === type ? [e.payload as SimEvents[K]] : [])),
    /** They fight him already, as every creature does that casts or strikes (its `Brain` says so). */
    engage: (mobs: readonly EntityId[], whom: EntityId) => {
      for (const mob of mobs) hit(mob, 1, whom);
    },
    /** One blow of its auto-attack, now. */
    strike: (mob: EntityId, whom: EntityId) => {
      world.remove(mob, SwingTimer);
      expect(startAutoAttack(ctx, mob, whom)).toEqual(OK);
      runTicks(sim, 1);
      stopAutoAttack(ctx, mob, 'command');
    },
    cooldowns: (entity: EntityId) =>
      Object.fromEntries(
        cooldownsOf(world, entity, sim.clock.nowMs).entries.map((e) => [e.skillId, e.remainingMs]),
      ),
    hp: (entity: EntityId) => world.require(entity, Health).hp,
    wears: (entity: EntityId) =>
      effectsOf(world, entity).map(({ skillId, index }) => `${skillId}#${index}`),
    at: (entity: EntityId) => {
      const { x, z } = world.require(entity, Position);
      return { dx: x - HOME.x, dz: z - HOME.z };
    },
    stagger: (entity: EntityId, source: EntityId) =>
      applyEffect(ctx, entity, {
        ...{ skillId: 'skill.web', index: 0, kind: 'debuff', source, durationMs: 1000 },
        ...{ modifiers: [], root: false, stagger: true, perTick: 0, ticks: 0, intervalMs: 0 },
      }),
  };
}

describe('held_readies', () => {
  const BRACE = form(1, {
    ...{ target: 'self', cooldownS: 20 },
    effects: [
      shield(200, {
        area: { kind: 'circle', r: 5, max_targets: 3 },
        holds: { stagger_s: 1.5 },
      }),
    ],
  });
  const BACK = form(2, { cooldownS: 8, rangeM: 12, effects: [testEffect.damage(1)] });
  const buttons: Setup['buttons'] = [
    [BRACE, { kind: 'held_readies', from: 80, skills: [BACK.id] }],
    [BACK],
  ];

  it('what the own shield takes from the own body adds up, and the skill is ready once', () => {
    const a = arena({ buttons });
    const [hero, friend] = [a.join('hero', 1, 0), a.join('friend', 2, 0, { rank: 0 })];
    const [mob] = a.herd as [EntityId];
    a.use(hero, SECOND, mob);
    a.use(hero, FIRST);
    a.hit(hero, 50, mob);
    // What it takes for a friend is not hers.
    a.hit(friend, 90, mob);
    expect(a.of('skills.readied')).toEqual([]);
    a.hit(hero, 30, mob);
    expect(a.of('skills.readied')).toEqual([{ entity: hero, skillIds: [SECOND.id] }]);
    a.use(hero, SECOND, mob);
    a.hit(hero, 100, mob);
    expect(a.of('skills.readied')).toHaveLength(1);
  });

  it('another shield over it does not count, nor does anything without rank 4', () => {
    const a = arena({ buttons });
    const [hero, plain] = [a.join('hero', 1, 0), a.join('plain', 20, 0, { rank: 3 })];
    const [mob] = a.herd as [EntityId];
    for (const one of [hero, plain]) {
      a.use(one, SECOND, a.chief);
      a.world.add(one, Position, { ...a.world.require(a.chief, Position) });
      a.use(one, SECOND, a.chief);
      a.use(one, FIRST);
    }
    setShield(a.ctx, hero, 300, 6000);
    a.hit(hero, 200, mob);
    a.hit(plain, 200, mob);
    expect(a.of('skills.readied')).toEqual([]);
    // And nobody hears of a shield that nobody looks after.
    expect(a.of('vitals.damaged').filter(({ shield: from }) => from)).toEqual([]);
    expect(a.of('vitals.shield_broken')).toEqual([]);
  });

  it('a lent answer given back in the middle of it: nothing more', () => {
    const a = arena({ buttons });
    const hero = a.join('hero', 1, 0);
    a.use(hero, FIRST);
    a.hit(hero, 79, a.herd[0]!);
    a.lend(hero, null);
    a.hit(hero, 79, a.herd[0]!);
    expect(a.of('skills.readied')).toEqual([]);
  });
});

describe('turned_pulled', () => {
  const CALL = form(1, { target: 'self', effects: [testEffect.taunt(10, 6)] });
  const buttons: Setup['buttons'] = [[CALL, { kind: 'turned_pulled', stop_m: 1.5, speed_mps: 14 }]];
  const far = (a: ReturnType<typeof arena>, one: EntityId, hero: EntityId) => {
    const [p, q] = [a.at(one), a.at(hero)];
    return Math.hypot(p.dx - q.dx, p.dz - q.dz);
  };

  it('ordinary ones slide to her in a straight line, whoever is near stays', () => {
    const a = arena({ buttons, mobs: 3 });
    const hero = a.join('hero', 0, 0);
    const [left, right, near] = a.herd as [EntityId, EntityId, EntityId];
    a.put(left, -9, 0);
    a.put(right, 0, 7);
    a.put(near, 2.4, 0);
    a.use(hero, FIRST);
    expect(a.of('movement.started').map(({ entity }) => entity)).toEqual([right, left]);
    a.run(6);
    expect(far(a, left, hero)).toBeCloseTo(1.5, 1);
    expect(far(a, right, hero)).toBeCloseTo(1.5, 1);
    // They are hers, and they strike her there.
    a.run(10);
    const strikers = new Set(a.of('combat.attack_resolved').map(({ src }) => src));
    expect([...strikers].sort((x, y) => x - y)).toEqual([left, right, near]);
  });

  it('a strong one is neither pulled nor broken, a gold cast of an ordinary one is, a grey one stays with its mark', () => {
    const a = arena({ buttons, mobs: 2 });
    const hero = a.join('hero', 0, 0);
    const [golden, marker] = a.herd as [EntityId, EntityId];
    a.put(golden, 8, 0);
    a.put(marker, 0, 8);
    a.put(a.chief, -8, 0);
    a.engage([golden, marker, a.chief], hero);
    for (const one of [golden, a.chief]) expect(a.use(one, gold, hero)).toEqual(OK);
    expect(a.use(marker, grey, hero)).toEqual(OK);
    a.use(hero, FIRST);
    expect(castingOf(a.world, golden)).toBeNull();
    expect(castingOf(a.world, a.chief)?.skillId).toBe(gold.id);
    expect(castingOf(a.world, marker)?.skillId).toBe(grey.id);
    a.run(5);
    expect(far(a, golden, hero)).toBeLessThan(1.7);
    expect([far(a, a.chief, hero), far(a, marker, hero)]).toEqual([8, 8]);
    expect(a.world.query(GroundMark)).toHaveLength(1);
  });

  it('it ends in front of a wall, and somebody who is held stays', () => {
    const a = arena({ buttons, mobs: 2, wallAtX: HOME.x + 4 });
    const hero = a.join('hero', 0, 0);
    const [behind, held] = a.herd as [EntityId, EntityId];
    a.put(behind, 9, 0);
    a.put(held, 0, 8);
    a.stagger(held, hero);
    a.use(hero, FIRST);
    a.run(4);
    expect(a.at(behind).dx).toBeGreaterThan(4);
    expect(a.at(held)).toEqual({ dx: 0, dz: 8 });
  });

  it('without rank 4 it only turns them', () => {
    const a = arena({ buttons });
    const hero = a.join('hero', 0, 0, { rank: 3 });
    a.put(a.herd[0]!, 9, 0);
    a.use(hero, FIRST);
    a.run(1);
    expect(a.of('movement.started').length).toBeGreaterThan(0);
    // At its own speed.
    expect(far(a, a.herd[0]!, hero)).toBeGreaterThan(8);
  });
});

describe('returned_staggers', () => {
  const BACK = form(1, {
    target: 'self',
    effects: [
      {
        ...(testEffect.damage(10) as Kind<'damage'>),
        area: { kind: 'circle', r: 4, max_targets: 4 },
        per_absorbed: { within_s: 6, cap: 160 },
      },
    ],
  });
  const buttons: Setup['buttons'] = [
    [BACK, { kind: 'returned_staggers', from: 40, stagger_s: 1.5 }],
  ];

  it('ordinary ones it hit stagger when it gave enough back, a strong one and the caster of a mark do not', () => {
    const a = arena({ buttons, mobs: 3 });
    const hero = a.join('hero', 0, 0);
    const [plain, golden, marker] = a.herd as [EntityId, EntityId, EntityId];
    const all = [plain, golden, marker, a.chief];
    all.forEach((one, i) => {
      a.put(one, 1, i / 2);
      a.hit(one, 1, hero);
    });
    a.use(golden, gold, hero);
    a.use(marker, grey, hero);
    const states = () => all.map((one) => isStaggered(a.world, one));
    setShield(a.ctx, hero, 39, 60_000);
    a.hit(hero, 39, plain);
    a.use(hero, FIRST);
    expect(states()).toEqual([false, false, false, false]);
    setShield(a.ctx, hero, 40, 60_000);
    a.hit(hero, 40, plain);
    a.run(1);
    a.use(hero, FIRST);
    expect(states()).toEqual([true, true, false, false]);
    expect(castingOf(a.world, golden)).toBeNull();
    expect(a.world.query(GroundMark)).toHaveLength(1);
    expect(effectsOf(a.world, plain)).toMatchObject([
      { skillId: BACK.id, index: 10, source: hero, durationMs: 1500 },
    ]);
    // All staggers share the one guard; a gold cast breaks all the same. The mark has landed, so its caster is an ordinary one again.
    a.run(30);
    a.use(golden, gold, hero);
    setShield(a.ctx, hero, 40, 60_000);
    a.hit(hero, 40, plain);
    a.use(hero, FIRST);
    expect(states()).toEqual([false, false, true, false]);
    expect(castingOf(a.world, golden)).toBeNull();
  });
});

describe('fallen_passes', () => {
  const WOUND = form(1, {
    cooldownS: 20,
    effects: [{ ...(testEffect.dot(5, 6, 1) as Kind<'dot'>), on_end: { ready: ['skill.form_1'] } }],
  });
  const buttons: Setup['buttons'] = [[WOUND, { kind: 'fallen_passes', within_m: 8, most: 2 }]];

  it('goes on to the two nearest that fight and do not bleed, a stagger before does not matter', () => {
    const a = arena({ buttons, mobs: 6 });
    const hero = a.join('hero', 0, 1);
    const [first, asleep, near, next, third, far] = a.herd as [
      EntityId,
      EntityId,
      EntityId,
      EntityId,
      EntityId,
      EntityId,
    ];
    [first, asleep, near, next, third, far].forEach((one, i) =>
      a.put(one, [0, 1, 2, 3, 4, 9][i]!, 0),
    );
    for (const one of [near, next, third, far]) {
      a.hit(one, 1, hero);
      startAutoAttack(a.ctx, one, hero);
    }
    a.use(hero, FIRST, first);
    a.stagger(first, hero);
    expect(a.of('skills.readied')).toHaveLength(1);
    a.run(5);
    a.hit(first, 9999, hero);
    const bleeding = () =>
      a.herd.filter((one) => effectsOf(a.world, one).some(({ kind }) => kind === 'dot'));
    expect(bleeding()).toEqual([near, next]);
    expect(effectsOf(a.world, near)).toMatchObject([{ index: 0, source: hero, ticksLeft: 6 }]);
    // Theirs are whole wounds: they give the button back, and one that falls passes it on past the one that bleeds. The last one has come near.
    a.use(hero, FIRST, near);
    a.run(1);
    a.hit(near, 9999, hero);
    expect(a.of('skills.readied')).toHaveLength(2);
    expect(bleeding()).toEqual([next, third, far]);
  });

  it('a wound that closed, one of somebody who fell and one of rank 3 end with their bearer', () => {
    for (const how of ['closed', 'fell', 'rank 3'] as const) {
      const a = arena({ buttons, mobs: 2 });
      const hero = a.join('hero', 0, 1, { rank: how === 'rank 3' ? 3 : 6 });
      const [first, second] = a.herd as [EntityId, EntityId];
      a.put(second, 3, 0);
      a.hit(second, 1, hero);
      startAutoAttack(a.ctx, second, hero);
      a.use(hero, FIRST, first);
      if (how === 'closed') a.run(61);
      if (how === 'fell') a.hit(hero, 9999, second);
      a.hit(first, 9999, how === 'fell' ? null : hero);
      expect(effectsOf(a.world, second), how).toEqual([]);
    }
  });
});

describe('comes_back', () => {
  const THROW = form(1, {
    rangeM: 12,
    effects: [testEffect.damage(100), { kind: 'interrupt', on: 'target', stagger_s: 2 }],
  });
  const buttons: Setup['buttons'] = [[THROW, { kind: 'comes_back', within_m: 8, share: 0.5 }]];

  it('hits the nearest that fights already for its share, and breaks his cast too', () => {
    const a = arena({ buttons, mobs: 4 });
    const hero = a.join('hero', 0, 0);
    const [target, asleep, second, third] = a.herd as [EntityId, EntityId, EntityId, EntityId];
    a.engage([target, second, third], hero);
    [target, asleep, second, third].forEach((one, i) => a.put(one, 5 + 2 * i, 0));
    for (const one of [target, second, third]) a.use(one, gold, hero);
    a.use(hero, FIRST, target);
    const hits = a.of('skills.hit');
    expect(hits.map(({ dst }) => dst)).toEqual([target, second]);
    expect(hits[1]!.dmg / hits[0]!.dmg).toBeCloseTo(0.5, 1);
    expect([target, asleep, second, third].map((one) => isStaggered(a.world, one))).toEqual([
      ...[true, false, true, false],
    ]);
    expect(castingOf(a.world, third)).not.toBeNull();
  });

  it('alone with one enemy, and with rank 3, it hits once', () => {
    for (const rank of [3, 6]) {
      const a = arena({ buttons, mobs: 2 });
      const hero = a.join('hero', 0, 0, { rank });
      const [target, second] = a.herd as [EntityId, EntityId];
      a.put(second, rank === 3 ? 3 : 10, 0);
      a.use(second, gold, hero);
      a.use(hero, FIRST, target);
      expect(a.of('skills.hit')).toHaveLength(1);
    }
  });
});

describe('fallen_renews and one_rune_is_enough', () => {
  const ALL_IN = form(1, {
    ...{ target: 'self', cooldownS: 45 },
    effects: [
      testEffect.buff([{ stat: 'patk', factor: 1.2 }], 8),
      { kind: 'exposed', on: 'target', takes: 1.5, duration_s: 8 },
    ],
  });

  it('whoever fell was an enemy of his: the buff and what it costs begin again, at most so long from the press', () => {
    const a = arena({ buttons: [[ALL_IN, { kind: 'fallen_renews', most_s: 16 }]], mobs: 5 });
    const [hero, other] = [a.join('hero', 1, 0), a.join('other', 0, 1)];
    const [one, two, three, stranger] = a.herd as [EntityId, EntityId, EntityId, EntityId];
    for (const foe of [one, two, three]) a.hit(foe, 1, hero);
    // They strike back all the while.
    a.world.add(hero, Health, { hp: 100_000, maxHp: 100_000 });
    const pressMs = a.sim.clock.nowMs;
    a.use(hero, FIRST);
    const endsIn = () => effectsOf(a.world, hero).map((e) => e.expiresAtMs - pressMs);
    const isOpen = () => exposedDamage(a.sim, hero, 100) === 150;
    a.run(50);
    a.hit(stranger, 9999, other);
    expect(endsIn()).toEqual([8000]);
    // Somebody else strikes the last blow.
    a.hit(one, 9999, other);
    expect(endsIn()).toEqual([13_000]);
    a.run(70);
    expect(isOpen()).toBe(true);
    a.hit(two, 1, hero);
    a.hit(two, 9999, hero);
    expect(endsIn()).toEqual([16_000]);
    a.hit(three, 9999, hero);
    expect(endsIn()).toEqual([16_000]);
    a.run(39);
    expect([endsIn().length, isOpen()]).toEqual([1, true]);
    a.run(2);
    expect([endsIn().length, isOpen()]).toEqual([0, false]);
  });

  it('one rune is as good as all of them while the buff lasts, none stays none', () => {
    const rune = { within_s: 8, share: 0.5, max: 3 };
    const BOLT = form(2, {
      rangeM: 12,
      effects: [{ ...(testEffect.damage(20, 0, 'magic') as Kind<'damage'>), per_rune: rune }],
    });
    const a = arena({ buttons: [[ALL_IN, { kind: 'one_rune_is_enough' }], [BOLT]] });
    const hero = a.join('hero', 1, 0);
    const [mob] = a.herd as [EntityId];
    const bolt = () => {
      a.use(hero, SECOND, mob);
      return a.of('skills.hit').at(-1)?.dmg;
    };
    a.use(hero, THIRD, mob);
    expect(runesOn(a.sim, hero, mob, rune)).toBe(1);
    a.use(hero, FIRST);
    expect(runesOn(a.sim, hero, mob, rune)).toBe(3);
    expect(bolt()).toBe(50);
    expect(runesOn(a.sim, hero, mob, rune)).toBe(0);
    expect(bolt()).toBe(20);
    a.run(81);
    a.use(hero, THIRD, mob);
    expect(bolt()).toBe(30);
  });
});

describe('stays_lit', () => {
  const LIGHT = form(1, {
    ...{ target: 'self', castTimeS: 1, cooldownS: 20 },
    ground: {
      ...{ shape: { kind: 'circle', r: 5 }, at: 'self', pulses: 4, every_s: 2 },
      ...{ max_targets: 2, friends: true },
    },
    effects: [shield(40, { duration_s: 2.3 })],
  });
  const buttons: Setup['buttons'] = [[LIGHT, { kind: 'stays_lit', within_m: 30 }]];

  it('whoever was lit is reached wherever he goes, as long as he is near its owner, and before anybody else', () => {
    const a = arena({ buttons });
    const hero = a.join('hero', 0, 0);
    const [bot, one, two, late] = [
      a.join('bot', 1, 0, { bot: true }),
      a.join('one', 4, 0, { rank: 0 }),
      a.join('two', 9, 0, { rank: 0 }),
      a.join('late', 12, 0, { rank: 0 }),
    ];
    const lit = () =>
      [hero, bot, one, two, late].map((who) => shieldOf(a.sim, who).remainingMs > 2000);
    a.use(hero, FIRST);
    a.run(11);
    expect(lit()).toEqual([true, true, true, false, false]);
    // The owner leaves, too; the mark itself never moves.
    const [mark] = a.world.query(GroundMark) as [EntityId];
    const place = { ...a.world.require(mark, Position) };
    a.put(hero, -20, 0);
    a.put(one, 9, 0);
    a.put(two, 1, 0);
    a.run(20);
    // A person takes the place of a bot at the next strike.
    expect(lit()).toEqual([true, false, true, true, false]);
    expect(a.world.require(mark, Position)).toEqual(place);
    a.put(late, 0.5, 0);
    a.put(two, 9.5, 0);
    a.put(one, 11, 0);
    a.run(20);
    // `one` is 31 m away from her now; `two` was lit before `late`, both have a place.
    expect(lit()).toEqual([true, false, false, true, true]);
    a.put(one, 9, 0);
    a.run(20);
    // The last strike: those lit already, the nearest first.
    expect(lit()).toEqual([true, false, true, false, true]);
    expect(a.world.query(GroundMark)).toEqual([]);
    a.run(1);
    expect([hero, bot, one, two, late].flatMap(a.wears)).toEqual([]);
  });

  it('they wear it until the last strike, and it goes out with its owner', () => {
    const a = arena({ buttons });
    const [hero, one] = [a.join('hero', 0, 0), a.join('one', 4, 0, { rank: 0 })];
    a.use(hero, FIRST);
    a.run(11);
    expect(effectsOf(a.world, one)).toMatchObject([
      { skillId: LIGHT.id, index: 10, kind: 'buff', durationMs: 6000, modifiers: [] },
    ]);
    a.run(20);
    expect(a.of('effects.applied').filter(({ entity }) => entity === one)).toHaveLength(1);
    a.hit(hero, 9999, a.herd[0]!);
    expect(a.wears(one)).toEqual([]);
  });

  it('without rank 4 whoever leaves it is left, and nobody wears anything', () => {
    const a = arena({ buttons });
    const [hero, one] = [a.join('hero', 0, 0, { rank: 3 }), a.join('one', 4, 0, { rank: 0 })];
    a.use(hero, FIRST);
    a.run(11);
    a.put(one, 9, 0);
    a.run(20);
    expect(shieldOf(a.sim, one).remainingMs).toBeLessThan(500);
    expect([hero, one].flatMap(a.wears)).toEqual([]);
    expect(a.world.require(a.world.query(GroundMark)[0]!, GroundMark).lit).toBeUndefined();
  });
});

describe('swallows_first', () => {
  const WARD = form(1, {
    ...{ target: 'self', cooldownS: 20 },
    effects: [
      {
        ...(testEffect.buff([{ stat: 'pdef', factor: 1.35 }], 12) as Kind<'buff'>),
        area: { kind: 'circle', r: 10, max_targets: 5 },
      },
    ],
  });
  const buttons: Setup['buttons'] = [[WARD, { kind: 'swallows_first' }]];

  it('the first plain blow at everybody it reached is gone, before the shield; the rest of the ward stays', () => {
    const a = arena({ buttons, mobs: 2 });
    const [hero, friend] = [a.join('hero', 1, 0), a.join('friend', 0, 1, { rank: 0 })];
    a.use(hero, FIRST);
    setShield(a.ctx, friend, 30, 60_000);
    // A strong one as well, and a skill goes through without using it up.
    a.put(a.chief, 0.5, 0);
    a.use(a.herd[0]!, slap, friend);
    const left = shieldOf(a.sim, friend).shield;
    expect(left).toBeLessThan(30);
    a.strike(a.chief, friend);
    const [blow] = a.of('combat.attack_resolved');
    expect(blow).toMatchObject({ dst: friend, dmg: 0, miss: false, killed: false });
    expect(blow!.absorbed).toBeGreaterThan(0);
    expect(a.of('vitals.damaged').at(-1)).toMatchObject({
      ...{ entity: friend, amount: 0, absorbed: blow!.absorbed, swallowed: true, hp: 1000 },
    });
    expect(shieldOf(a.sim, friend).shield).toBe(left);
    expect(a.wears(friend)).toEqual([`${WARD.id}#0`]);
    a.strike(a.herd[0]!, friend);
    expect(a.hp(friend)).toBeLessThan(1000);
    // Everybody has his own.
    a.strike(a.herd[1]!, hero);
    expect(a.hp(hero)).toBe(1000);
  });

  it('one that would have killed is gone as well; once the ward is over, or its giver has no rule, it is a blow', () => {
    const a = arena({ buttons });
    const hero = a.join('hero', 1, 0);
    const [mob] = a.herd as [EntityId];
    a.world.add(hero, Health, { hp: 1, maxHp: 1000 });
    a.use(hero, FIRST);
    a.strike(mob, hero);
    expect(a.hp(hero)).toBe(1);
    a.world.add(hero, Health, { hp: 1000, maxHp: 1000 });
    a.run(210);
    a.use(hero, FIRST);
    a.run(121);
    a.strike(mob, hero);
    const after = a.hp(hero);
    expect(after).toBeLessThan(1000);
    a.run(90);
    a.world.add(hero, Health, { hp: 1000, maxHp: 1000 });
    expect(a.use(hero, FIRST)).toEqual(OK);
    a.lend(hero, null);
    a.strike(mob, hero);
    expect(a.hp(hero)).toBeLessThan(1000);
  });
});

describe('broken_staggers', () => {
  const LEND = form(1, { target: 'ally', rangeM: 18, effects: [shield(20)] }, { ally: 'weakest' });
  const OTHER = form(2, { target: 'self', effects: [shield(20)] });
  const buttons: Setup['buttons'] = [[LEND, { kind: 'broken_staggers', stagger_s: 1.5 }], [OTHER]];

  it('whoever takes the last point of any light of hers staggers and does not strike, also on a friend', () => {
    const a = arena({ buttons, mobs: 2 });
    const [hero, friend] = [a.join('hero', 8, 0), a.join('friend', 1, 0, { rank: 0 })];
    const [first, second] = a.herd as [EntityId, EntityId];
    a.engage([first], friend);
    a.hit(friend, 100, first);
    a.use(hero, FIRST);
    expect(shieldOf(a.sim, friend).shield).toBe(20);
    a.hit(friend, 19, first);
    expect(isStaggered(a.world, first)).toBe(false);
    // One blow a second, so the next would come while he still staggers.
    startAutoAttack(a.ctx, first, friend);
    a.run(1);
    expect(isStaggered(a.world, first)).toBe(true);
    a.run(14);
    expect(a.of('combat.attack_resolved')).toHaveLength(1);
    a.run(3);
    expect(a.of('combat.attack_resolved')).toHaveLength(2);
    stopAutoAttack(a.ctx, first, 'command');
    // The one from the other button is hers as well.
    a.use(hero, SECOND);
    a.hit(hero, 500, second);
    expect(effectsOf(a.world, second)).toMatchObject([{ skillId: LEND.id, index: 10 }]);
  });

  it('not a strong one, not the ground, not somebody else, and not when its time was up', () => {
    const a = arena({ buttons, mobs: 2 });
    const [hero, plain] = [a.join('hero', 1, 0), a.join('plain', 0, 1, { rank: 3 })];
    const [first] = a.herd as [EntityId];
    a.use(hero, SECOND);
    a.hit(hero, 50, a.chief);
    a.use(hero, SECOND);
    a.hit(hero, 50, null);
    a.use(hero, SECOND);
    a.run(61);
    a.hit(hero, 50, first);
    a.use(plain, SECOND);
    a.hit(plain, 50, first);
    expect(a.of('effects.applied')).toEqual([]);
    expect(a.of('vitals.shield_broken').map(({ by }) => by)).toEqual([a.chief, null]);
  });
});

describe('full_jumps', () => {
  const BOLT = form(1, {
    rangeM: 12,
    effects: [
      {
        ...(testEffect.damage(100, 0, 'magic') as Kind<'damage'>),
        per_rune: { within_s: 8, share: 0.5, max: 2 },
      },
    ],
  });
  const buttons: Setup['buttons'] = [
    [BOLT, { kind: 'full_jumps', jump: { range_m: 8, shares: [0.4, 0.4] } }],
  ];

  it('with all its runes it goes on to two more that fight already, for a share of the whole blow', () => {
    const a = arena({ buttons, mobs: 5 });
    const hero = a.join('hero', 0, 0);
    const [target, asleep, one, two, three] = a.herd as [
      EntityId,
      EntityId,
      EntityId,
      EntityId,
      EntityId,
    ];
    [target, asleep, one, two, three].forEach((who, i) => a.put(who, 3 + i, 0));
    for (const who of [one, two, three]) startAutoAttack(a.ctx, who, hero);
    const bolt = () => {
      const from = a.of('skills.hit').length;
      a.use(hero, FIRST, target);
      return a
        .of('skills.hit')
        .slice(from)
        .map(({ dst, dmg }) => [dst, dmg]);
    };
    a.use(hero, SECOND, target);
    expect(bolt()).toEqual([[target, 150]]);
    a.run(51);
    for (const who of [one, two, three]) {
      stopAutoAttack(a.ctx, who, 'command');
      startAutoAttack(a.ctx, who, hero);
    }
    [target, asleep, one, two, three].forEach((who, i) => a.put(who, 3 + i, 0));
    a.use(hero, SECOND, target);
    a.use(hero, THIRD, target);
    expect(bolt()).toEqual([
      [target, 200],
      [one, 80],
      [two, 80],
    ]);
    // Used up by the one it was thrown at.
    expect(bolt()).toEqual([[target, 100]]);
  });
});

describe('next_cast_at_once', () => {
  const AGAIN = form(1, {
    ...{ target: 'self', cooldownS: 60 },
    effects: [{ kind: 'ready', on: 'target', skills: [SECOND.id] }],
  });
  const LONG = form(2, { castTimeS: 1.5, rangeM: 12, cooldownS: 5, effects: SECOND.effects });
  const CHOIR = form(3, {
    ...{ castTimeS: 2, rangeM: 12, mpCost: 30 },
    ground: { shape: { kind: 'circle', r: 5 }, at: 'target', pulses: 3, every_s: 1.5 },
    effects: [testEffect.damage(10, 0, 'magic')],
  });
  const buttons: Setup['buttons'] = [
    [AGAIN, { kind: 'next_cast_at_once', within_s: 8 }],
    [LONG],
    [CHOIR],
  ];

  it('the next cast lands in the same step, pays as ever, and the one after it takes its time', () => {
    const a = arena({ buttons });
    const hero = a.join('hero', 2, 0);
    const [mob] = a.herd as [EntityId];
    a.use(hero, FIRST);
    expect(a.wears(hero)).toEqual([`${AGAIN.id}#10`]);
    expect(a.use(hero, SECOND, mob)).toEqual(OK);
    expect(a.of('skills.cast_started')).toMatchObject([{ skillId: LONG.id, castMs: 0 }]);
    expect(a.wears(hero)).toEqual([]);
    a.run(1);
    expect(a.of('skills.hit')).toHaveLength(1);
    expect(a.cooldowns(hero)).toMatchObject({ [SECOND.id]: 5000 });
    a.run(51);
    a.use(hero, SECOND, mob);
    a.run(10);
    expect(a.of('skills.hit')).toHaveLength(1);
  });

  it('a mark on the ground as well: it strikes now and then in its own time', () => {
    const a = arena({ buttons });
    const hero = a.join('hero', 6, 0);
    const [mob] = a.herd as [EntityId];
    a.use(hero, FIRST);
    a.use(hero, THIRD, mob);
    a.run(1);
    expect(a.of('skills.hit')).toHaveLength(1);
    expect(a.world.query(GroundMark)).toHaveLength(1);
    a.run(30);
    expect(a.of('skills.hit')).toHaveLength(3);
  });

  it('a refused button keeps the promise, time and a returned answer end it', () => {
    const a = arena({ buttons });
    const hero = a.join('hero', 2, 0);
    const [mob] = a.herd as [EntityId];
    a.use(hero, FIRST);
    expect(a.use(hero, SECOND).ok).toBe(false);
    expect(a.wears(hero)).toHaveLength(1);
    a.run(81);
    a.use(hero, SECOND, mob);
    expect(castingOf(a.world, hero)!.endsMs - a.sim.clock.nowMs).toBe(1500);
  });
});

/** What an attacker tried. */
describe('under attack', () => {
  const WOUND = form(1, {
    cooldownS: 20,
    effects: [{ ...(testEffect.dot(5, 6, 1) as Kind<'dot'>), on_end: { ready: ['skill.form_1'] } }],
  });
  const PASSES: Setup['buttons'] = [[WOUND, { kind: 'fallen_passes', within_m: 8, most: 2 }]];
  const WARD = form(1, {
    ...{ target: 'self', cooldownS: 20 },
    effects: [
      {
        ...(testEffect.buff([{ stat: 'pdef', factor: 1.35 }], 12) as Kind<'buff'>),
        area: { kind: 'circle', r: 10, max_targets: 5 },
      },
    ],
  });
  const LIGHT = form(1, {
    ...{ target: 'self', castTimeS: 1, cooldownS: 20 },
    ground: {
      ...{ shape: { kind: 'circle', r: 5 }, at: 'self', pulses: 4, every_s: 2 },
      ...{ max_targets: 2, friends: true },
    },
    effects: [shield(40, { duration_s: 2.3 })],
  });

  /** Ann's wounded one falls beside one that bleeds from Bob, who has three buttons and no rule; then Bob's falls. */
  const twoBlades = (rank: number) => {
    const a = arena({ buttons: PASSES, mobs: 2 });
    const [ann, bob] = [a.join('ann', 0, 1, { rank }), a.join('bob', 3, 1, { rank: 3 })];
    const [first, second] = a.herd as [EntityId, EntityId];
    a.put(second, 3, 0);
    startAutoAttack(a.ctx, second, bob);
    expect(a.use(bob, FIRST, second)).toEqual(OK);
    expect(a.use(ann, FIRST, first)).toEqual(OK);
    a.hit(first, 9999, ann);
    a.hit(second, 9999, bob);
    return a.of('skills.readied').filter(({ entity }) => entity === bob).length;
  };
  it('beside a blade of rank III somebody else gets his button back when his wounded one falls', () => {
    expect(twoBlades(3)).toBe(1);
  });
  it('beside one of rank IV as well: a passed wound does not take the place of his', () => {
    expect(twoBlades(6)).toBe(1);
  });

  it('the ward of somebody without the rule leaves the first blow to the one that has it, and no longer than she promised', () => {
    const warded = (afterTicks: number, isSpent = false) => {
      const a = arena({ buttons: [[WARD, { kind: 'swallows_first' }]] });
      const [five, three] = [a.join('five', 1, 0), a.join('three', 0, 1, { rank: 3 })];
      a.use(five, FIRST);
      if (isSpent) a.strike(a.herd[0]!, five);
      a.run(60);
      a.use(three, FIRST);
      a.run(afterTicks);
      a.strike(a.herd[0]!, five);
      return a.hp(five) === 1000;
    };
    expect(warded(10)).toBe(true);
    expect(warded(10, true)).toBe(false);
    // Her twelve seconds are over, those of the other are not.
    expect(warded(70)).toBe(false);
  });

  it('a swallowed blow counts as taken by a shield: Odveta gives it back (P6.md §3)', () => {
    const BACK = form(2, {
      target: 'self',
      effects: [
        {
          ...(testEffect.damage(10) as Kind<'damage'>),
          area: { kind: 'circle', r: 5, max_targets: 4 },
          per_absorbed: { within_s: 6, cap: 160 },
        },
      ],
    });
    const back = (isWarded: boolean) => {
      const a = arena({ buttons: [[WARD, { kind: 'swallows_first' }], [BACK]] });
      const hero = a.join('hero', 1, 0);
      const [mob] = a.herd as [EntityId];
      if (isWarded) a.use(hero, FIRST);
      a.strike(mob, hero);
      startAutoAttack(a.ctx, mob, hero);
      a.use(hero, SECOND);
      return a.of('skills.hit').at(-1)?.dmg;
    };
    expect(back(true)).toBeGreaterThan(back(false)!);
  });

  it('two lights over one friend: one owner falls, the friend and the other owner are gone for good', () => {
    const a = arena({ buttons: [[LIGHT, { kind: 'stays_lit', within_m: 30 }]] });
    const [one, two] = [a.join('one', 0, 0), a.join('two', 1, 0)];
    const friend = a.join('friend', 2, 0, { rank: 0 });
    a.use(one, FIRST);
    a.run(5);
    a.use(two, FIRST);
    a.run(12);
    expect(a.world.query(GroundMark)).toHaveLength(2);
    a.hit(one, 9999, a.herd[0]!);
    expect(a.world.query(GroundMark)).toHaveLength(1);
    a.put(friend, 12, 0);
    a.run(40);
    expect(shieldOf(a.sim, friend).shield).toBe(40);
    a.world.destroyEntity(friend);
    a.world.destroyEntity(two);
    a.run(30);
    expect(a.world.query(GroundMark)).toEqual([]);
    expect(a.wears(one)).toEqual([]);
  });

  it('an answer given back in the middle of the light: whoever has left it is left', () => {
    const a = arena({ buttons: [[LIGHT, { kind: 'stays_lit', within_m: 30 }]] });
    const [hero, friend] = [a.join('hero', 0, 0), a.join('friend', 4, 0, { rank: 0 })];
    a.use(hero, FIRST);
    a.run(11);
    a.lend(hero, null);
    a.put(friend, 9, 0);
    a.run(20);
    expect(shieldOf(a.sim, friend).remainingMs).toBeLessThan(500);
    a.run(45);
    expect([hero, friend].flatMap(a.wears)).toEqual([]);
  });

  it('whoever has gone far away still passes his wound on, and is in a fight again', () => {
    const fight = (rank: number) => {
      const a = arena({ buttons: PASSES, mobs: 2 });
      const [hero, other] = [a.join('hero', 0, 1, { rank }), a.join('other', 1, 1, { rank: 0 })];
      const [first, second] = a.herd as [EntityId, EntityId];
      a.put(second, 3, 0);
      a.use(hero, FIRST, first);
      a.world.add(hero, Position, { x: 5, z: 75, heading: 0 });
      a.run(55);
      startAutoAttack(a.ctx, second, other);
      a.hit(first, 9999, other);
      a.run(75);
      return isInCombat(a.ctx, hero);
    };
    expect([fight(3), fight(6)]).toEqual([false, true]);
  });

  it("no rule finds or moves a creature that is somebody else's", () => {
    const TAUNT = form(1, { target: 'self', effects: [testEffect.taunt(10, 6)] });
    const THROW = form(2, { rangeM: 12, effects: [testEffect.damage(10, 0, 'magic')] });
    const BOLT = form(3, {
      rangeM: 12,
      effects: [
        {
          ...(testEffect.damage(100, 0, 'magic') as Kind<'damage'>),
          per_rune: { within_s: 8, share: 0.5, max: 1 },
        },
      ],
    });
    const a = arena({
      buttons: [
        [TAUNT, { kind: 'turned_pulled', stop_m: 1.5, speed_mps: 14 }],
        [THROW, { kind: 'comes_back', within_m: 8, share: 0.5 }],
        [BOLT, { kind: 'full_jumps', jump: { range_m: 8, shares: [0.4, 0.4] } }],
      ],
      mobs: 2,
    });
    const [hero, other] = [a.join('hero', 0, 0), a.join('other', 8, 1, { rank: 0 })];
    const [open, own] = a.herd as [EntityId, EntityId];
    a.put(open, 5, 0);
    a.put(own, 7, 0);
    startAutoAttack(a.ctx, own, other);
    a.world.add(own, Private, { characterIds: ['other'] });
    a.use(hero, SECOND, open);
    a.use(hero, THIRD, open);
    a.use(hero, FIRST);
    a.run(5);
    expect(a.of('skills.hit').map(({ dst }) => dst)).not.toContain(own);
    expect(a.of('skills.taunted').map(({ mob }) => mob)).toEqual([open]);
    const p = arena({ buttons: PASSES, mobs: 2 });
    const [ann, bob] = [p.join('ann', 0, 1), p.join('bob', 3, 1, { rank: 0 })];
    const [first, second] = p.herd as [EntityId, EntityId];
    p.put(second, 3, 0);
    startAutoAttack(p.ctx, second, bob);
    p.world.add(second, Private, { characterIds: ['bob'] });
    expect(p.use(ann, FIRST, first)).toEqual(OK);
    p.hit(first, 9999, ann);
    expect(p.wears(second)).toEqual([]);
  });
});
