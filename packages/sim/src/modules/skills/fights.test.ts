/**
 * R2.1 (docs/milestones/R2.md §3): the new kinds of effects with every module of the game: interrupt and stagger, shield,
 * cleanse, a blow around the caster, traps, a run in a straight line, and what a strong creature makes of a root.
 */
import type {
  ContentBundle,
  Mob as MobTemplate,
  Skill,
  SkillEffect,
} from '@ronnage/content-schema';
import { describe, expect, it, vi } from 'vitest';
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
import { Brain } from '../ai';
import { autoAttackTargetOf, COMBAT_COMMANDS } from '../combat';
import { applyEffect, effectsOf, isRooted, isStaggered } from '../effects';
import { addPatch } from '../hazards';
import { GroundMark } from '../marks';
import { Immobile, isDashing, isMoving, MOVEMENT_COMMANDS, speedFactorOf } from '../movement';
import { findPlayerEntity, PRESENCE_COMMANDS } from '../presence';
import { GAME_MODULES } from '../registry';
import { isSitting, REST_COMMANDS } from '../rest';
import { Position } from '../spatial';
import { Mob, SPAWN_COMMANDS } from '../spawn';
import { applyDamage, Dead, Health, isInCombat, setShield, shieldOf } from '../vitals';
import { castingOf, cooldownsOf, SKILLS_ERRORS, useSkill } from './index';

const ZONE = 'zone.arena';
const HOME = { x: 30, z: 30 };

const interrupt: SkillEffect = { kind: 'interrupt', on: 'target', stagger_s: 2 };
const shield = (power: number, durationS = 8): SkillEffect => ({
  kind: 'shield',
  on: 'target',
  power,
  scaling: 0,
  stat: 'pdef',
  duration_s: durationS,
});
const dash = (minM: number, stopM: number): SkillEffect => ({
  kind: 'dash',
  on: 'target',
  min_m: minM,
  stop_m: stopM,
  speed_mps: 18,
});

// Of the player.
const SLAM = createTestSkill({ id: 'skill.slam', effects: [testEffect.damage(5), interrupt] });
const STANCE = createTestSkill({
  id: 'skill.stance',
  target: 'self',
  effects: [{ kind: 'cleanse', on: 'target', what: ['root', 'slow'], immune_s: 4 }, shield(30)],
});
const SWEEP = createTestSkill({
  id: 'skill.sweep',
  target: 'self',
  effects: [
    {
      ...(testEffect.damage(20) as Extract<SkillEffect, { kind: 'damage' }>),
      area: { kind: 'cone', r: 3.5, deg: 140, max_targets: 2 },
    },
  ],
});
const SNARE = createTestSkill({
  id: 'skill.snare',
  target: 'self',
  cooldownS: 5,
  ground: { shape: { kind: 'circle', r: 2.5 }, at: 'self', arm_s: 1, wait_s: 6 },
  effects: [testEffect.damage(10), testEffect.debuff([], 3, true)],
});
const CHARGE = createTestSkill({ id: 'skill.charge', rangeM: 12, effects: [dash(4, 1.6)] });
// Of creatures.
const SMOKE = createTestSkill({
  id: 'skill.smoke',
  castTimeS: 3,
  cooldownS: 10,
  rangeM: 8,
  interruptible: true,
  effects: [testEffect.damage(50)],
});
const GRIM = createTestSkill({ ...pick(SMOKE), id: 'skill.grim', interruptible: false });
const STOMP = createTestSkill({
  ...pick(SMOKE),
  id: 'skill.stomp',
  ground: { shape: { kind: 'circle', r: 3 }, at: 'self' },
});
const TRAMPLE = createTestSkill({
  ...pick(SMOKE),
  id: 'skill.trample',
  castTimeS: 2,
  rangeM: 20,
  interruptible: false,
  ground: { shape: { kind: 'line', len: 16, w: 3 }, at: 'self' },
  effects: [testEffect.damage(20), dash(1, 1)],
});
const MINE = [SLAM, STANCE, SWEEP, SNARE, CHARGE];
const THEIRS = [SMOKE, GRIM, STOMP, TRAMPLE];

function pick({ effects, cast_time_s, cooldown_s, range_m }: Skill) {
  return {
    effects,
    castTimeS: cast_time_s,
    cooldownS: cooldown_s,
    rangeM: range_m,
    interruptible: true,
  };
}

interface Setup {
  mobs?: number;
  mob?: Partial<Pick<MobTemplate, 'rank'>>;
  stats?: Partial<MobTemplate['stats']>;
  /** Cells closed at this place (metres from the creature). */
  closed?: (dx: number, dz: number) => boolean;
  skills?: Partial<ContentBundle['balance']['skills']>;
  ai?: Partial<MobTemplate['ai']>;
  /** Its skills in this order (default: all). */
  casts?: Skill[];
}

/** One creature (or more in one spot) that casts only when the test says so. */
function arena(setup: Setup = {}) {
  const { mobs = 1, mob: more, stats, closed = () => false, skills, ai, casts = THEIRS } = setup;
  const map = createTestMap(
    'map.arena',
    Array.from({ length: 120 }, (_, row) =>
      Array.from({ length: 120 }, (_, col) =>
        closed((col + 0.5) / 2 - HOME.x, (row + 0.5) / 2 - HOME.z) ? '#' : '.',
      ).join(''),
    ),
  );
  const template: MobTemplate = {
    ...createTestMob({
      id: 'mob.brute',
      stats: { hp: 5000, patk: 40, move_speed: 4, ...stats },
      ai: { type: 'passive', aggro_range: 0, leash_range: 40, ...ai },
      skills: casts.map(({ id }) => id),
    }),
    ...more,
  };
  const cls = {
    ...createTestClass({ id: 'class.t', zoneId: ZONE, baseHp: 1000 }),
    skills: MINE.map(({ id }) => id),
  };
  const base = createTestContent();
  const sim = createTestSimulation({
    modules: GAME_MODULES,
    content: createTestContent({
      maps: { [map.id]: map },
      zones: {
        [ZONE]: {
          ...createTestZone({ id: ZONE, spawn: { x: 5, z: 5 }, map }),
          spawns: [{ mob: template.id, count: mobs, center: HOME, radius: 0 }],
        },
      },
      classes: { [cls.id]: cls },
      mobs: { [template.id]: template },
      skills: Object.fromEntries([...MINE, ...THEIRS].map((skill) => [skill.id, skill])),
      balance: {
        ...base.balance,
        marks: TEST_MARK_RULES,
        hazards: { ...TEST_HAZARD_RULES },
        combat: { ...base.balance.combat, miss_chance: 0, crit_chance: 0, damage_variance: 0 },
        skills: {
          ...base.balance.skills,
          gcd_s: 0,
          miss_chance: 0,
          mob_use_chance: 0,
          stagger_immune_s: 8,
          strong_root_factor: 0.5,
          ...skills,
        },
        ai: { ...base.balance.ai, wander_radius_m: 0 },
      },
    }),
  });
  const events: EmittedEvent[] = [];
  sim.bus.onAny((event) => events.push(event));
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE } });
  runTicks(sim, 1);
  const ctx = contextOf(sim);
  const { world } = sim;
  const herd = world.query(Mob);
  const put = (entity: EntityId, dx: number, dz: number, heading = 0) =>
    world.add(entity, Position, { x: HOME.x + dx, z: HOME.z + dz, heading });
  const join = (name: string, dx: number, dz: number): EntityId => {
    const payload = { characterId: name, name, classId: cls.id, zoneId: ZONE };
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: { ...payload, position: { x: 5, z: 5, heading: 0 } },
    });
    runTicks(sim, 1);
    const entity = findPlayerEntity(world, name) as EntityId;
    put(entity, dx, dz);
    runTicks(sim, 1);
    return entity;
  };
  const of = <K extends keyof SimEvents>(type: K): SimEvents[K][] =>
    events.flatMap((e) => (e.type === type ? [e.payload as SimEvents[K]] : []));
  return {
    sim,
    ctx,
    world,
    mob: herd[0] as EntityId,
    herd,
    put,
    join,
    of,
    run: (ticks: number) => runTicks(sim, ticks),
    use: (caster: EntityId, skill: Skill, target?: EntityId) =>
      useSkill(ctx, caster, skill.id, target === undefined ? {} : { targetId: target }),
    order: (type: string, actor: EntityId, payload: unknown) => {
      sim.enqueue({ type, actor, payload });
      runTicks(sim, 1);
    },
    hp: (entity: EntityId) => world.require(entity, Health).hp,
    at: (entity: EntityId) => {
      const { x, z } = world.require(entity, Position);
      return { x: x - HOME.x, z: z - HOME.z };
    },
    root: (entity: EntityId, source: EntityId, more: Partial<Parameters<typeof applyEffect>[2]>) =>
      applyEffect(ctx, entity, {
        skillId: 'skill.web',
        index: 0,
        kind: 'debuff',
        source,
        durationMs: 5000,
        modifiers: [],
        root: true,
        perTick: 0,
        ticks: 0,
        intervalMs: 0,
        ...more,
      }),
  };
}
const OK = { ok: true };

/** The creature fights the player and has just begun to cast. */
function casting(skill: Skill, setup: Setup = {}) {
  const a = arena(setup);
  const hero = a.join('hero', 1.2, 0);
  applyDamage(a.ctx, a.mob, 1, hero);
  a.run(3);
  expect(autoAttackTargetOf(a.world, a.mob)).toBe(hero);
  expect(a.use(a.mob, skill, hero)).toEqual(OK);
  a.run(5);
  return { ...a, hero };
}

describe('interrupt', () => {
  it('breaks a cast that can be broken: mark gone, full cooldown, two seconds without walking, blows or skills', () => {
    const a = casting(STOMP);
    expect(a.world.query(GroundMark)).toHaveLength(1);
    const swings = a.of('combat.attack_resolved').length;
    expect(a.use(a.hero, SLAM, a.mob)).toEqual(OK);
    expect(a.of('skills.cast_ended')).toEqual([
      { entity: a.mob, skillId: STOMP.id, result: 'interrupted', reason: 'interrupted' },
    ]);
    expect(a.of('marks.ended').map(({ result }) => result)).toEqual(['cancelled']);
    expect(cooldownsOf(a.world, a.mob, a.sim.clock.nowMs).entries).toEqual([
      { skillId: STOMP.id, remainingMs: 10_000, totalMs: 10_000 },
    ]);
    expect(isStaggered(a.world, a.mob)).toBe(true);
    expect(a.use(a.mob, GRIM, a.hero)).toEqual({ ok: false, reason: SKILLS_ERRORS.staggered });
    // He stands right there, later so far that it would run after him.
    a.run(12);
    a.put(a.hero, 6, 0);
    a.run(7);
    expect(a.at(a.mob)).toEqual({ x: 0, z: 0 });
    a.put(a.hero, 1.2, 0);
    expect(a.of('combat.attack_resolved')).toHaveLength(swings);
    // Over: it goes on with the same enemy, it never thought of going home.
    a.run(3);
    expect(isStaggered(a.world, a.mob)).toBe(false);
    expect(a.world.require(a.mob, Brain)).toMatchObject({ state: 'engaged', enemy: a.hero });
    expect(a.of('combat.attack_resolved').slice(swings)[0]).toMatchObject({ src: a.mob });
    expect(a.of('skills.hit').filter(({ src }) => src === a.mob)).toEqual([]);
  });

  it('only hurts whoever casts nothing, or something nobody can break', () => {
    const plain = casting(GRIM);
    expect(plain.use(plain.hero, SLAM, plain.mob)).toEqual(OK);
    expect(castingOf(plain.world, plain.mob)).not.toBeNull();
    expect(isStaggered(plain.world, plain.mob)).toBe(false);
    expect(plain.of('skills.hit')).toHaveLength(1);
    const idle = arena();
    const hero = idle.join('hero', 1.2, 0);
    expect(idle.use(hero, SLAM, idle.mob)).toEqual(OK);
    expect(effectsOf(idle.world, idle.mob)).toEqual([]);
  });

  it('staggers again only eight seconds after the last stagger, but breaks every cast', () => {
    const a = casting(SMOKE);
    a.use(a.hero, SLAM, a.mob);
    // 2 s staggered + 8 s of rest; the second cast is broken 0.1 s too early for another stagger.
    a.run(99);
    expect(a.use(a.mob, STOMP, a.hero)).toEqual(OK);
    a.use(a.hero, SLAM, a.mob);
    expect(castingOf(a.world, a.mob)).toBeNull();
    expect(isStaggered(a.world, a.mob)).toBe(false);
    a.run(2);
    expect(a.use(a.mob, SMOKE, a.hero)).toEqual(OK);
    a.use(a.hero, SLAM, a.mob);
    expect(isStaggered(a.world, a.mob)).toBe(true);
  });

  it('a staggered creature takes fright only afterwards', () => {
    const a = casting(SMOKE, { ai: { flee: { hp_pct: 0.5, distance_m: 8, speed_factor: 1.3 } } });
    a.use(a.hero, SLAM, a.mob);
    applyDamage(a.ctx, a.mob, 3000, a.hero);
    a.run(19);
    expect(a.world.require(a.mob, Brain)).toMatchObject({ state: 'engaged', scared: false });
    a.run(6);
    expect(a.world.require(a.mob, Brain)).toMatchObject({ state: 'fleeing', scared: true });
    expect(isMoving(a.world, a.mob)).toBe(true);
  });

  it('a creature that dies of the blow is not staggered any more', () => {
    const a = casting(SMOKE);
    applyDamage(a.ctx, a.mob, a.hp(a.mob) - 1, a.hero);
    a.use(a.hero, SLAM, a.mob);
    expect(a.world.has(a.mob, Dead)).toBe(true);
    expect(isStaggered(a.world, a.mob)).toBe(false);
    expect(a.of('skills.cast_ended').map(({ reason }) => reason)).toEqual(['died']);
  });
});

describe('shield', () => {
  it('takes blows first; a blow it takes whole is a blow all the same', () => {
    const a = arena();
    const hero = a.join('hero', 1.2, 0);
    a.order(REST_COMMANDS.sit, hero, { sit: true });
    expect(isSitting(a.world, hero)).toBe(true);
    expect(setShield(a.ctx, hero, 30, 8000)).toBe(true);
    expect(applyDamage(a.ctx, hero, 20, a.mob)).toEqual({ hp: 1000, died: false });
    expect(a.of('vitals.damaged').at(-1)).toMatchObject({ amount: 0, absorbed: 20, hp: 1000 });
    expect(isSitting(a.world, hero)).toBe(false);
    expect(isInCombat(a.ctx, hero)).toBe(true);
    applyDamage(a.ctx, hero, 25, a.mob);
    expect(a.of('vitals.damaged').at(-1)).toMatchObject({ amount: 15, absorbed: 10, hp: 985 });
    expect(shieldOf(a.ctx, hero)).toEqual({ shield: 0, remainingMs: 0 });
    applyDamage(a.ctx, hero, 5, a.mob);
    expect(a.of('vitals.damaged').at(-1)).not.toHaveProperty('absorbed');
    expect(a.hp(hero)).toBe(980);
  });

  it('every report of a blow tells the two parts apart and calls no saved life a kill', () => {
    const a = arena();
    const hero = a.join('hero', 1.2, 0);
    const wound = () => a.world.add(hero, Health, { hp: 3, maxHp: 1000 });
    const reported = (type: 'combat.attack_resolved' | 'skills.hit' | 'effects.ticked') =>
      a.of(type).at(-1);
    applyDamage(a.ctx, a.mob, 1, hero);
    wound();
    setShield(a.ctx, hero, 500, 60_000);
    a.run(6);
    expect(reported('combat.attack_resolved')).toMatchObject({ dmg: 0, killed: false });
    expect(reported('combat.attack_resolved')?.absorbed).toBeGreaterThan(20);
    a.use(a.mob, SMOKE, hero);
    a.run(30);
    expect(reported('skills.hit')).toMatchObject({ dmg: 0, killed: false });
    expect(reported('skills.hit')?.absorbed).toBeGreaterThan(20);
    applyEffect(a.ctx, hero, {
      skillId: 'skill.poison',
      index: 0,
      kind: 'dot',
      source: a.mob,
      durationMs: 1000,
      modifiers: [],
      root: false,
      perTick: 7,
      ticks: 1,
      intervalMs: 1000,
    });
    a.run(11);
    expect(reported('effects.ticked')).toMatchObject({ amount: 0, absorbed: 7, killed: false });
    expect(a.world.has(hero, Dead)).toBe(false);
  });

  it('a weaker one never replaces what is left of a stronger one, an equal one renews the time', () => {
    const a = arena();
    const hero = a.join('hero', 1.2, 0);
    a.use(hero, STANCE);
    expect(shieldOf(a.ctx, hero)).toEqual({ shield: 30, remainingMs: 8000 });
    a.run(10);
    expect(setShield(a.ctx, hero, 29, 60_000)).toBe(false);
    expect(shieldOf(a.ctx, hero).remainingMs).toBe(7000);
    a.use(hero, STANCE);
    expect(shieldOf(a.ctx, hero).remainingMs).toBe(8000);
    applyDamage(a.ctx, hero, 10, a.mob);
    expect(setShield(a.ctx, hero, 25, 1000)).toBe(true);
    expect(shieldOf(a.ctx, hero)).toEqual({ shield: 25, remainingMs: 1000 });
  });

  it('is gone when its time is over, and says so once', () => {
    const a = arena();
    const hero = a.join('hero', 1.2, 0);
    a.use(hero, STANCE);
    a.run(79);
    expect(shieldOf(a.ctx, hero).shield).toBe(30);
    expect(a.of('vitals.shield_changed')).toHaveLength(1);
    a.run(1);
    applyDamage(a.ctx, hero, 10, a.mob);
    expect(a.hp(hero)).toBe(990);
    a.run(5);
    expect(a.of('vitals.shield_changed')).toHaveLength(2);
  });

  it('lies over the burns of the ground too', () => {
    const a = arena();
    const hero = a.join('hero', 1.2, 0);
    a.use(hero, STANCE);
    a.world.add(hero, Health, { hp: 30, maxHp: 1000 });
    const { x, z } = a.world.require(hero, Position);
    addPatch(a.ctx, {
      shape: { kind: 'circle', r: 2 },
      x,
      z,
      heading: 0,
      zoneId: ZONE,
      hazard: 'ember',
      ms: 400,
      source: a.mob,
      skillId: STOMP.id,
    });
    a.run(1);
    // 50 points, 30 of them for the shield.
    expect(a.of('hazards.burned')).toMatchObject([{ amount: 20, absorbed: 30, killed: false }]);
    expect(a.hp(hero)).toBe(10);
    expect(a.of('vitals.damaged').at(-1)).toMatchObject({ hazard: 'ember', absorbed: 30 });
  });
});

describe('cleanse', () => {
  it('takes a web off at once and keeps the next ones away for its time', () => {
    const a = arena();
    const hero = a.join('hero', 1.2, 0);
    a.root(hero, a.mob, {});
    expect(a.world.has(hero, Immobile)).toBe(true);
    a.use(hero, STANCE);
    expect(a.world.has(hero, Immobile)).toBe(false);
    expect(a.of('effects.removed')).toMatchObject([{ skillId: 'skill.web', reason: 'cleared' }]);
    expect(a.root(hero, a.mob, {})).toBe(false);
    a.run(39);
    expect(a.root(hero, a.mob, {})).toBe(false);
    a.run(1);
    expect(a.root(hero, a.mob, {})).toBe(true);
    expect(isRooted(a.world, hero)).toBe(true);
  });

  it('takes only the slowness of a debuff that does more, now and while it lasts', () => {
    const a = arena();
    const hero = a.join('hero', 1.2, 0);
    const cut = {
      root: false,
      modifiers: [
        { stat: 'move_speed' as const, factor: 0.5 },
        { stat: 'patk' as const, factor: 0.8 },
      ],
    };
    a.root(hero, a.mob, cut);
    const slowed = speedFactorOf(a.world, hero);
    const left = () => effectsOf(a.world, hero).find(({ skillId }) => skillId === 'skill.web');
    a.use(hero, STANCE);
    expect(speedFactorOf(a.world, hero)).toBeCloseTo(slowed * 2);
    expect(left()?.modifiers).toEqual([{ stat: 'patk', factor: 0.8 }]);
    a.root(hero, a.mob, cut);
    expect(left()?.modifiers).toEqual([{ stat: 'patk', factor: 0.8 }]);
  });

  it('is no help against a stagger', () => {
    const a = arena();
    const hero = a.join('hero', 1.2, 0);
    a.root(hero, a.mob, { root: false, stagger: true });
    expect(a.use(hero, STANCE)).toEqual({ ok: false, reason: SKILLS_ERRORS.staggered });
    expect(a.world.has(hero, Immobile)).toBe(true);
  });
});

describe('a blow around the caster', () => {
  /** Four creatures: two in front, one behind the player, one far. */
  function herd() {
    const a = arena({ mobs: 4 });
    const hero = a.join('hero', 0, 0);
    const [front, beside, behind, far] = a.herd as [EntityId, EntityId, EntityId, EntityId];
    a.put(front, 0, 2);
    a.put(beside, 1.5, 1.5);
    a.put(behind, 0, -2);
    a.put(far, 0, 4);
    const dst = () => a.of('skills.hit').map((hit) => hit.dst);
    return { ...a, hero, front, beside, behind, far, dst };
  }

  it('hits only who fights already, and the selected one: nobody is woken by accident', () => {
    const a = herd();
    expect(a.use(a.hero, SWEEP)).toEqual(OK);
    expect(a.dst()).toEqual([]);
    applyDamage(a.ctx, a.beside, 1, a.hero);
    a.use(a.hero, SWEEP);
    expect(a.dst()).toEqual([a.beside]);
    expect(a.world.require(a.front, Brain).state).toBe('idle');
    a.order(COMBAT_COMMANDS.target, a.hero, { entityId: a.front });
    a.put(a.hero, 0, 0);
    a.put(a.beside, 1.5, 1.5);
    a.use(a.hero, SWEEP);
    expect(a.dst().slice(1)).toEqual([a.front, a.beside].sort((x, y) => x - y));
  });

  it('turns to the selected enemy within its reach, else it looks where the caster looks', () => {
    const a = herd();
    for (const mob of a.herd) applyDamage(a.ctx, mob, 1, a.hero);
    a.order(COMBAT_COMMANDS.target, a.hero, { entityId: a.behind });
    a.put(a.hero, 0, 0);
    a.put(a.behind, 0, -2);
    a.use(a.hero, SWEEP);
    expect(a.dst()).toEqual([a.behind]);
    a.order(COMBAT_COMMANDS.target, a.hero, { entityId: a.far });
    a.put(a.hero, 0, 0, Math.PI);
    a.put(a.behind, 0, -2);
    a.put(a.far, 0, 4);
    a.use(a.hero, SWEEP);
    expect(a.dst().slice(1)).toEqual([a.behind]);
  });

  it('of too many takes the selected one and the nearest, and rolls in the order of ids', () => {
    const a = herd();
    for (const mob of a.herd) applyDamage(a.ctx, mob, 1, a.hero);
    a.order(COMBAT_COMMANDS.target, a.hero, { entityId: a.far });
    a.put(a.hero, 0, 0);
    a.put(a.front, 0, 1);
    a.put(a.beside, 1, 1.2);
    a.put(a.behind, 0, 2);
    a.put(a.far, 0, 3.4);
    const drawn = vi.spyOn(a.sim.rng, 'next');
    a.use(a.hero, SWEEP);
    expect(a.dst()).toEqual([a.front, a.far]);
    expect(drawn).toHaveBeenCalledTimes(6);
  });
});

describe('a trap', () => {
  it('is harmless at first, then holds everybody inside as soon as one stands in it, and is gone', () => {
    const a = arena({ mobs: 3 });
    const hero = a.join('hero', 0, 0);
    const [near, edge, out] = a.herd as [EntityId, EntityId, EntityId];
    a.put(near, 1, 0);
    a.put(edge, 0, 2.45);
    a.put(out, 0, 2.6);
    expect(a.use(hero, SNARE)).toEqual(OK);
    expect(a.of('skills.used')).toHaveLength(1);
    a.run(9);
    expect(a.of('skills.hit')).toEqual([]);
    a.run(1);
    expect(a.of('skills.hit').map(({ dst, mark, miss }) => [dst, mark, miss])).toEqual([
      [near, true, false],
      [edge, true, false],
    ]);
    expect([near, edge, out].map((mob) => isRooted(a.world, mob))).toEqual([true, true, false]);
    expect(a.of('marks.ended')).toMatchObject([{ result: 'landed', hit: [near, edge] }]);
    expect(a.world.query(GroundMark)).toEqual([]);
    // Paid once, by laying it.
    expect(a.of('skills.used')).toHaveLength(1);
    expect(a.world.require(near, Brain)).toMatchObject({ state: 'engaged', enemy: hero });
  });

  it('waits for whoever comes, wherever its owner is meanwhile', () => {
    const a = arena();
    const hero = a.join('hero', 10, 0);
    a.use(hero, SNARE);
    a.run(30);
    a.put(hero, 20, 0);
    a.put(a.mob, 11, 1);
    a.run(1);
    expect(a.of('skills.hit')).toMatchObject([{ src: hero, dst: a.mob, mark: true }]);
  });

  it('nobody came: it is over; a new one takes the place of the old one; it goes with its owner', () => {
    const ends = (end: (a: ReturnType<typeof arena>, hero: EntityId) => void, ticks: number) => {
      const a = arena();
      const hero = a.join('hero', 10, 0);
      a.use(hero, SNARE);
      a.run(ticks);
      end(a, hero);
      return [a.of('marks.ended').map(({ result }) => result), a.world.query(GroundMark).length];
    };
    const nothing = () => undefined;
    expect(ends(nothing, 69)).toEqual([[], 1]);
    expect(ends(nothing, 70)).toEqual([['over'], 0]);
    expect(ends((a, hero) => void a.use(hero, SNARE), 50)).toEqual([['over'], 1]);
    expect(ends((a, hero) => void applyDamage(a.ctx, hero, 5000, null), 20)).toEqual([
      ['cancelled'],
      0,
    ]);
    expect(ends((a, hero) => a.world.destroyEntity(hero), 20)).toEqual([['cancelled'], 0]);
  });

  it('a strong creature is never held, only slowed for the same time', () => {
    for (const mob of [{ rank: 'rare' as const }, {}]) {
      const a = arena({ mob });
      const hero = a.join('hero', 1, 0);
      a.use(hero, SNARE);
      a.run(10);
      const isStrong = 'rank' in mob;
      expect(isRooted(a.world, a.mob)).toBe(!isStrong);
      expect(speedFactorOf(a.world, a.mob)).toBe(isStrong ? 0.5 : 1);
      a.run(31);
      expect(speedFactorOf(a.world, a.mob)).toBe(1);
      expect(a.world.has(a.mob, Immobile)).toBe(false);
    }
    // Content without the rule: a root is a root.
    const old = arena({ mob: { rank: 'rare' }, skills: { strong_root_factor: undefined } });
    const hero = old.join('hero', 1, 0);
    old.use(hero, SNARE);
    old.run(10);
    expect(isRooted(old.world, old.mob)).toBe(true);
  });
});

describe('a run in a straight line', () => {
  it('a creature runs along its mark when it lands, past whoever it fights, and goes on fighting', () => {
    // It would use another skill as soon as it may.
    const a = arena({ skills: { mob_use_chance: 1 }, casts: [TRAMPLE, GRIM] });
    const hero = a.join('hero', 4, 0);
    applyDamage(a.ctx, a.mob, 1, hero);
    a.run(1);
    if (!castingOf(a.world, a.mob)) expect(a.use(a.mob, TRAMPLE, hero)).toEqual(OK);
    expect(castingOf(a.world, a.mob)?.skillId).toBe(TRAMPLE.id);
    const from = a.at(a.mob);
    a.run(20);
    expect(a.of('skills.hit')).toMatchObject([{ dst: hero, mark: true }]);
    expect(isDashing(a.world, a.mob)).toBe(true);
    expect(a.of('movement.started').at(-1)).toMatchObject({ entity: a.mob, speed: 18 });
    a.run(4);
    expect(isDashing(a.world, a.mob)).toBe(true);
    expect(a.at(a.mob).x).toBeGreaterThan(5);
    expect(autoAttackTargetOf(a.world, a.mob)).toBe(hero);
    const swings = a.of('combat.attack_resolved').length;
    a.run(5);
    // 15 of the 16 m, then it turns back.
    const turned = a.of('movement.stopped').filter(({ entity }) => entity === a.mob);
    expect(turned.at(-1)?.x).toBeCloseTo(HOME.x + from.x + 15);
    // Then the other skill, and its blows.
    a.run(60);
    expect(a.of('skills.cast_started').map(({ skillId }) => skillId)).toEqual([
      TRAMPLE.id,
      GRIM.id,
    ]);
    expect(a.of('combat.attack_resolved').length).toBeGreaterThan(swings);
    expect(a.world.require(a.mob, Brain).state).toBe('engaged');
  });

  it('a creature runs along its mark whoever stands right in the middle of it', () => {
    const a = arena();
    const hero = a.join('hero', 0.3, 0);
    applyDamage(a.ctx, a.mob, 1, hero);
    expect(a.use(a.mob, TRAMPLE, hero)).toEqual(OK);
    a.run(21);
    expect(isDashing(a.world, a.mob)).toBe(true);
  });

  it('ends in front of a wall', () => {
    const a = arena({ closed: (dx) => dx > 6 && dx < 7 });
    const hero = a.join('hero', 4, 0);
    applyDamage(a.ctx, a.mob, 1, hero);
    a.use(a.mob, TRAMPLE, hero);
    a.run(29);
    const stopped = a.of('movement.stopped').filter(({ entity }) => entity === a.mob);
    expect(stopped.at(-1)?.x).toBeGreaterThan(HOME.x + 5.8);
    expect(stopped.at(-1)?.x).toBeLessThanOrEqual(HOME.x + 6);
  });

  it('towards the target it stops short, refuses who is too near, and any own movement ends it', () => {
    const a = arena();
    const hero = a.join('hero', -10, 0);
    a.order(COMBAT_COMMANDS.attack, hero, { entityId: a.mob });
    a.put(hero, -10, 0);
    a.run(1);
    expect(a.use(hero, CHARGE, a.mob)).toEqual(OK);
    expect(autoAttackTargetOf(a.world, hero)).toBe(a.mob);
    a.run(6);
    expect(a.at(hero).x).toBeCloseTo(-1.6);
    expect(isMoving(a.world, hero)).toBe(false);
    expect(autoAttackTargetOf(a.world, hero)).toBe(a.mob);
    expect(a.use(hero, CHARGE, a.mob)).toEqual({ ok: false, reason: SKILLS_ERRORS.too_close });

    const b = arena();
    const other = b.join('other', -10, 0);
    b.use(other, CHARGE, b.mob);
    b.run(1);
    b.order(MOVEMENT_COMMANDS.moveTo, other, { x: HOME.x - 10, z: HOME.z + 5, seq: 1 });
    expect(isDashing(b.world, other)).toBe(false);
    expect(isMoving(b.world, other)).toBe(true);
  });

  it('towards the target a straight way has to be open; nobody runs who is held, nor strikes from there', () => {
    const refused = { ok: false, reason: SKILLS_ERRORS.no_run };
    const a = arena();
    const hero = a.join('hero', -10, 0);
    a.root(hero, a.mob, {});
    expect(a.use(hero, CHARGE, a.mob)).toEqual(refused);
    expect(a.hp(a.mob)).toBe(5000);
    expect(a.of('skills.used')).toEqual([]);
    const b = arena({ closed: (dx, dz) => Math.abs(dx + 5) < 0.6 && Math.abs(dz) < 3 });
    const other = b.join('other', -10, 0);
    expect(b.use(other, CHARGE, b.mob)).toEqual(refused);
    b.put(other, -10, 8);
    expect(b.use(other, CHARGE, b.mob)).toEqual({ ok: false, reason: SKILLS_ERRORS.out_of_range });
    b.put(other, 0, 8);
    expect(b.use(other, CHARGE, b.mob)).toEqual(OK);
  });
});

it('the same seed gives the same fight', () => {
  const fight = () => {
    const a = casting(STOMP, { mobs: 2 });
    a.use(a.hero, SLAM, a.mob);
    a.use(a.hero, STANCE);
    a.use(a.hero, SNARE);
    a.run(40);
    a.use(a.hero, SWEEP);
    a.run(40);
    return JSON.stringify([a.of('skills.hit'), a.of('vitals.damaged'), a.of('effects.applied')]);
  };
  expect(fight()).toBe(fight());
});
