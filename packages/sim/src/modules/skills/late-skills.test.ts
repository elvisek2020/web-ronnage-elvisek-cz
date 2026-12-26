/**
 * R2.2 (docs/milestones/R2.md §11): what the skills of the levels 16, 18 and 20 need, with every module of the game: a run of a
 * player, a blow only a weak target feels, one that jumps on, help for the people around, a mark that strikes again, a blink.
 */
import type { Mob as MobTemplate, Skill, SkillEffect } from '@ronnage/content-schema';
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
import { autoAttackTargetOf, COMBAT_COMMANDS } from '../combat';
import { applyEffect, effectsOf, isRooted } from '../effects';
import { HazardShelter } from '../hazards';
import { GroundMark } from '../marks';
import { isDashing, isMoving, MOVEMENT_COMMANDS, steerStateOf } from '../movement';
import { findPlayerEntity, PRESENCE_COMMANDS } from '../presence';
import { GAME_MODULES } from '../registry';
import { isSitting, REST_COMMANDS } from '../rest';
import { Position } from '../spatial';
import { Mob, SPAWN_COMMANDS } from '../spawn';
import { applyDamage, Dead, Health, isFoughtOver, Mana } from '../vitals';
import {
  castingOf,
  cooldownsOf,
  isSkillReady,
  SKILLS_COMMANDS,
  SKILLS_ERRORS,
  useSkill,
} from './index';

const ZONE = 'zone.arena';
const HOME = { x: 40, z: 40 };
const OK = { ok: true };
const no = (reason: string) => ({ ok: false, reason });

const damage = (power: number, more: object = {}) => ({ ...testEffect.damage(power), ...more });
const around = { kind: 'circle', r: 12, max_targets: 2 } as const;

const CHARGE = createTestSkill({
  id: 'skill.charge',
  mpCost: 5,
  cooldownS: 15,
  rangeM: 12,
  effects: [
    { kind: 'dash', on: 'target', min_m: 4, stop_m: 1.6, speed_mps: 18 },
    testEffect.damage(20),
  ],
});
const FINISHER = createTestSkill({
  id: 'skill.finisher',
  mpCost: 5,
  cooldownS: 12,
  onlyIf: { hp_below: 0.35, or_staggered: true },
  effects: [testEffect.damage(100)],
});
const OATH = createTestSkill({
  id: 'skill.oath',
  target: 'self',
  cooldownS: 120,
  effects: [
    { ...testEffect.buff([{ stat: 'patk', factor: 1.25 }], 15), area: around } as SkillEffect,
    { kind: 'hot', on: 'target', power: 8, scaling: 0, ticks: 6, interval_s: 2, area: around },
  ],
});
const CHAIN = createTestSkill({
  id: 'skill.chain',
  rangeM: 18,
  effects: [damage(100, { jump: { range_m: 8, shares: [0.7, 0.5] } })],
});
const STEP = createTestSkill({
  id: 'skill.step',
  target: 'self',
  effects: [
    { kind: 'cleanse', on: 'target', what: ['root'] },
    { kind: 'blink', on: 'target', distance_m: 8 },
  ],
});
const CHOIR = createTestSkill({
  id: 'skill.choir',
  castTimeS: 2,
  rangeM: 18,
  ground: {
    shape: { kind: 'circle', r: 5 },
    at: 'target',
    pulses: 4,
    every_s: 1.5,
    max_targets: 2,
  },
  effects: [testEffect.damage(10)],
});
const BOLT = createTestSkill({ id: 'skill.bolt', rangeM: 18, effects: [testEffect.damage(1)] });
const MINE = [CHARGE, FINISHER, OATH, CHAIN, STEP, CHOIR, BOLT];
// Of creatures.
const BELL = createTestSkill({
  id: 'skill.bell',
  castTimeS: 3,
  rangeM: 10,
  interruptible: true,
  effects: [
    {
      ...testEffect.buff([{ stat: 'patk', factor: 1.2 }], 10),
      on: 'self',
      area: { ...around, r: 10 },
    } as SkillEffect,
  ],
});
const STOMP = createTestSkill({
  id: 'skill.stomp',
  castTimeS: 2,
  rangeM: 12,
  ground: { shape: { kind: 'circle', r: 3 }, at: 'self' },
  effects: [testEffect.damage(20)],
});
const VENOM = createTestSkill({
  id: 'skill.venom',
  rangeM: 12,
  effects: [
    { kind: 'dot', on: 'target', school: 'magic', power: 0, scaling: 1, ticks: 2, interval_s: 1 },
  ],
});
const THEIRS = [BELL, STOMP, VENOM];

interface Place {
  /** Template of `MOBS`, metres from the middle. */
  mob: string;
  dx: number;
  dz: number;
}
const MOBS: MobTemplate[] = [
  ['mob.bell', 'ash'],
  ['mob.shield', 'ash'],
  ['mob.wolf', undefined],
].map(([id, band]) =>
  createTestMob({
    id: id as MobTemplate['id'],
    stats: { hp: 1000, patk: 10, matk: 30, move_speed: 4 },
    ai: {
      type: 'passive',
      aggro_range: 0,
      leash_range: 60,
      ...(band ? { pack_call: { radius_m: 1, band } } : {}),
    },
    skills: THEIRS.map((skill) => skill.id),
  }),
);
const at = (mob: string, dx: number, dz = 0): Place => ({ mob, dx, dz });

function arena(
  places: Place[],
  closed: (dx: number, dz: number) => boolean = () => false,
  attackRange = 10,
) {
  const map = createTestMap(
    'map.arena',
    Array.from({ length: 160 }, (_, row) =>
      Array.from({ length: 160 }, (_, col) =>
        closed((col + 0.5) / 2 - HOME.x, (row + 0.5) / 2 - HOME.z) ? '#' : '.',
      ).join(''),
    ),
  );
  const cls = {
    ...createTestClass({
      id: 'class.t',
      zoneId: ZONE,
      baseHp: 2000,
      combat: { attack_range: attackRange },
    }),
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
          spawns: places.map(({ mob, dx, dz }) => ({
            mob: mob as MobTemplate['id'],
            count: 1,
            center: { x: HOME.x + dx, z: HOME.z + dz },
            radius: 0,
          })),
        },
      },
      classes: { [cls.id]: cls },
      mobs: Object.fromEntries(MOBS.map((mob) => [mob.id, mob])),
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
          magic_crit_chance: 0,
          mob_use_chance: 0,
          approach_max_s: 15,
        },
        ai: { ...base.balance.ai, wander_radius_m: 0 },
      },
    }),
  });
  const events: EmittedEvent[] = [];
  sim.bus.onAny((event) => events.push(event));
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE } });
  runTicks(sim, 1);
  const { world } = sim;
  const ctx = contextOf(sim);
  const put = (entity: EntityId, dx: number, dz: number, heading = 0) =>
    world.add(entity, Position, { x: HOME.x + dx, z: HOME.z + dz, heading });
  return {
    sim,
    ctx,
    world,
    herd: world.query(Mob),
    put,
    run: (ticks: number) => runTicks(sim, ticks),
    join: (name: string, dx: number, dz: number): EntityId => {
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
    },
    of: <K extends keyof SimEvents>(type: K): SimEvents[K][] =>
      events.flatMap((e) => (e.type === type ? [e.payload as SimEvents[K]] : [])),
    use: (caster: EntityId, skill: Skill, target?: EntityId) =>
      useSkill(ctx, caster, skill.id, target === undefined ? {} : { targetId: target }),
    order: (type: string, actor: EntityId, payload: unknown) => {
      sim.enqueue({ type, actor, payload });
      const [last] = sim.step().commands.slice(-1);
      return last?.result;
    },
    hp: (entity: EntityId) => world.require(entity, Health).hp,
    mp: (entity: EntityId) => world.require(entity, Mana).mp,
    place: (entity: EntityId) => {
      const { x, z } = world.require(entity, Position);
      return { x: x - HOME.x, z: z - HOME.z };
    },
    /** Every creature fights `hero`, without a scratch worth counting. */
    wake: (hero: EntityId, ...mobs: EntityId[]) => {
      for (const mob of mobs) applyDamage(ctx, mob, 1, hero);
    },
    hold: (entity: EntityId, source: EntityId, stagger = false) =>
      applyEffect(ctx, entity, {
        skillId: 'skill.web',
        index: 0,
        kind: 'debuff',
        source,
        durationMs: 20_000,
        modifiers: [],
        root: !stagger,
        ...(stagger ? { stagger: true as const } : {}),
        perTick: 0,
        ticks: 0,
        intervalMs: 0,
      }),
  };
}

describe('a run of a player (dash)', () => {
  it('from afar he walks into range first, runs, strikes and goes on attacking', () => {
    const a = arena([at('mob.wolf', 0)]);
    const [wolf] = a.herd as [EntityId];
    const hero = a.join('hero', -20, 0);
    a.order(COMBAT_COMMANDS.attack, hero, { entityId: wolf, seq: 3 });
    const mp = a.mp(hero);
    expect(
      a.order(SKILLS_COMMANDS.use, hero, { skillId: CHARGE.id, targetId: wolf, seq: 4 }),
    ).toEqual(OK);
    expect(isDashing(a.world, hero)).toBe(false);
    for (let i = 0; i < 60 && !isDashing(a.world, hero); i++) a.run(1);
    expect(isDashing(a.world, hero)).toBe(true);
    // The client takes only a path under its newest number.
    expect(a.of('movement.started').at(-1)).toMatchObject({ seq: 4, speed: 18 });
    // The walk brings him into reach of the skill, no nearer.
    expect(a.of('movement.started').at(-1)?.points[0]?.x).toBeLessThan(HOME.x - 10.5);
    expect(a.mp(hero)).toBeLessThan(mp);
    // The blow comes with the beginning of the run.
    expect(a.of('skills.hit')).toMatchObject([{ src: hero, dst: wolf, dmg: 18 }]);
    a.run(8);
    expect(isMoving(a.world, hero)).toBe(false);
    expect(autoAttackTargetOf(a.world, hero)).toBe(wolf);
    expect(a.of('combat.attack_resolved').some(({ src }) => src === hero)).toBe(true);
  });

  it('keys held down during the run do not break it, a click does', () => {
    const a = arena([at('mob.wolf', 0)]);
    const [wolf] = a.herd as [EntityId];
    const hero = a.join('hero', -10, 0);
    a.order(MOVEMENT_COMMANDS.steer, hero, { angle: 16384, seq: 1 });
    a.put(hero, -10, 0);
    a.order(COMBAT_COMMANDS.target, hero, { entityId: wolf });
    a.order(SKILLS_COMMANDS.use, hero, { skillId: CHARGE.id, targetId: wolf });
    expect(steerStateOf(a.world, hero)).toMatchObject({
      seq: 1,
      active: false,
      ended: 'superseded',
    });
    expect(isDashing(a.world, hero)).toBe(true);
    // The camera turns: a new intent. It is answered as ended, so the client rests its keys.
    expect(a.order(MOVEMENT_COMMANDS.steer, hero, { angle: 20000, seq: 2 })).toEqual(OK);
    expect(steerStateOf(a.world, hero)).toMatchObject({
      seq: 2,
      active: false,
      ended: 'superseded',
    });
    expect(isDashing(a.world, hero)).toBe(true);
    // Its heartbeats wake nothing up, not even after the run.
    a.run(6);
    expect(a.place(hero).x).toBeGreaterThan(-2);
    a.order(MOVEMENT_COMMANDS.steer, hero, { angle: 20000, seq: 2 });
    expect(steerStateOf(a.world, hero)?.active).toBe(false);
    a.order(MOVEMENT_COMMANDS.steer, hero, { angle: 20000, seq: 3 });
    expect(steerStateOf(a.world, hero)?.active).toBe(true);

    const b = arena([at('mob.wolf', 0)]);
    const other = b.join('other', -10, 0);
    b.use(other, CHARGE, b.herd[0]);
    b.order(MOVEMENT_COMMANDS.stop, other, { seq: 5 });
    expect(isMoving(b.world, other)).toBe(false);
  });
});

describe('a run in reach', () => {
  const MELEE = 2;

  it('is announced like a walk into range, before its path: the client follows no other path of a skill', () => {
    const a = arena([at('mob.wolf', 0)]);
    const [wolf] = a.herd as [EntityId];
    const hero = a.join('hero', -9, 0);
    a.order(COMBAT_COMMANDS.attack, hero, { entityId: wolf, seq: 3 });
    const heard: string[] = [];
    a.sim.bus.on('skills.approach_started', ({ seq }) => heard.push(`run ${seq}`));
    a.sim.bus.on('movement.started', ({ entity, seq, speed }) => {
      if (entity === hero) heard.push(`path ${seq} ${speed}`);
    });
    a.sim.bus.on('skills.approach_ended', ({ seq, end }) => heard.push(`${end} ${seq}`));
    a.order(SKILLS_COMMANDS.use, hero, { skillId: CHARGE.id, targetId: wolf, seq: 4 });
    expect(heard).toEqual(['run 4', 'path 4 18', 'used 4']);
    // So does the way the attack takes from there: its number is that of the run.
    a.run(8);
    a.put(wolf, 25, 0);
    a.run(1);
    expect(heard.at(-1)).toMatch(/^path 4 /);
  });

  it('takes the attack along: whoever hit somebody else stays with the one he ran to', () => {
    const a = arena([at('mob.wolf', 0), at('mob.wolf', 10)], undefined, MELEE);
    const [one, two] = a.herd as [EntityId, EntityId];
    const hero = a.join('hero', 1.5, 0);
    a.order(COMBAT_COMMANDS.attack, hero, { entityId: one, seq: 1 });
    for (const mob of [one, two]) a.hold(mob, hero);
    a.order(COMBAT_COMMANDS.target, hero, { entityId: two });
    a.order(SKILLS_COMMANDS.use, hero, { skillId: CHARGE.id, targetId: two, seq: 3 });
    a.run(40);
    expect(autoAttackTargetOf(a.world, hero)).toBe(two);
    expect(a.place(hero).x).toBeGreaterThan(8);
  });

  it('goes back to the other one when the blow has killed the one he ran to; without an attack it starts none', () => {
    const a = arena([at('mob.wolf', 0), at('mob.wolf', 10)], undefined, MELEE);
    const [one, two] = a.herd as [EntityId, EntityId];
    const hero = a.join('hero', 1.5, 0);
    a.order(COMBAT_COMMANDS.attack, hero, { entityId: one, seq: 1 });
    a.hold(one, hero);
    a.world.add(two, Health, { hp: 1, maxHp: 1000 });
    a.order(SKILLS_COMMANDS.use, hero, { skillId: CHARGE.id, targetId: two, seq: 3 });
    a.run(40);
    expect(autoAttackTargetOf(a.world, hero)).toBe(one);
    expect(a.of('movement.started').at(-1)?.seq).toBe(3);

    const b = arena([at('mob.wolf', 0)], undefined, MELEE);
    const other = b.join('other', -9, 0);
    b.order(SKILLS_COMMANDS.use, other, { skillId: CHARGE.id, targetId: b.herd[0], seq: 1 });
    b.run(8);
    expect(autoAttackTargetOf(b.world, other)).toBeNull();
  });

  it('gets him up from his seat', () => {
    const a = arena([at('mob.wolf', 0)]);
    const hero = a.join('hero', -9, 0);
    expect(a.order(REST_COMMANDS.sit, hero, { sit: true })).toEqual(OK);
    a.order(SKILLS_COMMANDS.use, hero, { skillId: CHARGE.id, targetId: a.herd[0], seq: 1 });
    expect(isSitting(a.world, hero)).toBe(false);
    a.run(8);
    expect(a.place(hero).x).toBeCloseTo(-1.6);
  });
});

describe('a blow only a weak target feels (only_if)', () => {
  it('is refused without a price until the target is weak or staggered', () => {
    const a = arena([at('mob.wolf', 0)]);
    const [wolf] = a.herd as [EntityId];
    const hero = a.join('hero', 1.5, 0);
    const mp = a.mp(hero);
    expect(a.use(hero, FINISHER, wolf)).toEqual(no(SKILLS_ERRORS.not_yet));
    expect(a.mp(hero)).toBe(mp);
    expect(isSkillReady(a.world, hero, FINISHER.id, a.sim.clock.nowMs)).toBe(true);
    // Exactly the share is not below it.
    applyDamage(a.ctx, wolf, 650, hero);
    expect(a.use(hero, FINISHER, wolf)).toEqual(no(SKILLS_ERRORS.not_yet));
    applyDamage(a.ctx, wolf, 1, hero);
    expect(a.use(hero, FINISHER, wolf)).toEqual(OK);

    const b = arena([at('mob.wolf', 0)]);
    const other = b.join('other', 1.5, 0);
    b.hold(b.herd[0]!, other, true);
    expect(b.use(other, FINISHER, b.herd[0])).toEqual(OK);
  });

  it('nobody walks for nothing: asked before the walk, and again on arrival', () => {
    const a = arena([at('mob.wolf', 0)]);
    const [wolf] = a.herd as [EntityId];
    const hero = a.join('hero', 9, 0);
    const press = () =>
      a.order(SKILLS_COMMANDS.use, hero, { skillId: FINISHER.id, targetId: wolf });
    expect(press()).toEqual(no(SKILLS_ERRORS.not_yet));
    expect(isMoving(a.world, hero)).toBe(false);
    a.world.add(wolf, Health, { hp: 300, maxHp: 1000 });
    expect(press()).toEqual(OK);
    a.world.add(wolf, Health, { hp: 1000, maxHp: 1000 });
    a.run(60);
    expect(a.of('skills.approach_ended')).toMatchObject([{ end: 'refused', error: 'not_yet' }]);
    expect(a.of('skills.used')).toEqual([]);
  });
});

describe('a blow that jumps', () => {
  it('goes from one to the next that fights already, in the order of its way, with its shares', () => {
    // The nearest one sleeps; the last two stand within reach of the one before them only.
    const a = arena([
      at('mob.wolf', 20),
      at('mob.wolf', 0),
      at('mob.wolf', 14),
      at('mob.wolf', 7),
      at('mob.wolf', 1),
    ]);
    const [last, first, third, second, asleep] = a.herd;
    const hero = a.join('hero', 0, -6);
    a.wake(hero, last!, third!, second!);
    expect(a.use(hero, CHAIN, first)).toEqual(OK);
    const hits = a.of('skills.hit').map(({ dst, dmg }) => [dst, dmg]);
    expect(hits).toEqual([
      [first, 91],
      [second, 64],
      [third, 45],
    ]);
    expect(isFoughtOver(a.world, asleep!)).toBe(false);
  });

  it('three rolls for everybody, looked up before the first one: neither a miss nor a kill ends it', () => {
    const a = arena([at('mob.wolf', 0), at('mob.wolf', 5)]);
    const [one, two] = a.herd as [EntityId, EntityId];
    const hero = a.join('hero', 0, -6);
    a.wake(hero, two);
    a.world.add(one, Health, { hp: 1, maxHp: 1000 });
    let rolls = 0;
    const next = a.ctx.rng.next.bind(a.ctx.rng);
    a.ctx.rng.next = () => {
      rolls += 1;
      return next();
    };
    a.use(hero, CHAIN, one);
    expect(a.world.has(one, Dead)).toBe(true);
    expect(a.of('skills.hit').map(({ dst }) => dst)).toEqual([one, two]);
    expect(rolls).toBeGreaterThanOrEqual(6);
  });

  it('of two just as near takes the lower id, and nobody else in reach ends it', () => {
    const a = arena([at('mob.wolf', 0), at('mob.wolf', 0, 4), at('mob.wolf', 0, -4)]);
    const [first, north, south] = a.herd;
    const hero = a.join('hero', 9, 0);
    a.wake(hero, north!, south!);
    a.use(hero, CHAIN, first);
    expect(a.of('skills.hit').map(({ dst }) => dst)).toEqual([first, north, south]);
  });
});

describe('help for the people around (area of a buff and a hot)', () => {
  const marked = (a: ReturnType<typeof arena>, entity: EntityId) =>
    effectsOf(a.world, entity).map(({ kind, source }) => [kind, source]);

  it('of a player: himself and the nearest living characters', () => {
    const a = arena([at('mob.wolf', 1)]);
    const hero = a.join('hero', 0, 0);
    const far = a.join('far', 11, 0);
    const dead = a.join('dead', 2, 0);
    const near = a.join('near', 0, 3);
    const nearer = a.join('nearer', 0, 2);
    applyDamage(a.ctx, dead, 100_000, null);
    a.world.add(near, Health, { hp: 100, maxHp: 2000 });
    expect(a.use(hero, OATH)).toEqual(OK);
    const both = [
      ['buff', hero],
      ['hot', hero],
    ];
    expect(marked(a, hero)).toEqual(both);
    expect(marked(a, near)).toEqual(both);
    expect(marked(a, nearer)).toEqual(both);
    for (const one of [far, dead, a.herd[0]!]) expect(marked(a, one)).toEqual([]);
    a.run(21);
    expect(a.hp(near)).toBeGreaterThanOrEqual(108);
    // A second oath renews the first, whoever swears it.
    a.use(near, OATH);
    expect(marked(a, hero)).toHaveLength(2);
  });

  it('of a creature: its band, whatever the template, and nobody else', () => {
    const a = arena([
      at('mob.bell', 0),
      at('mob.shield', 5),
      at('mob.wolf', 2),
      at('mob.shield', 11),
    ]);
    const [bell, shield, wolf, away] = a.herd;
    const hero = a.join('hero', 0, 3);
    a.wake(hero, bell!);
    expect(a.use(bell!, BELL, hero)).toEqual(OK);
    a.run(31);
    expect(marked(a, bell!)).toEqual([['buff', bell]]);
    expect(marked(a, shield!)).toEqual([['buff', bell]]);
    for (const one of [wolf!, away!, hero]) expect(marked(a, one)).toEqual([]);
  });
});

it('magic of a creature takes its own matk against the mdef of the player', () => {
  const a = arena([at('mob.wolf', 0)]);
  const hero = a.join('hero', 3, 0);
  a.use(a.herd[0]!, VENOM, hero);
  expect(effectsOf(a.world, hero)[0]?.perTick).toBeGreaterThan(15);
});

describe('a mark that strikes again (pulses)', () => {
  const singing = (places: Place[]) => {
    const a = arena(places);
    const hero = a.join('hero', 0, -9);
    // It would walk out of it to its enemy.
    a.hold(a.herd[0]!, hero);
    expect(a.use(hero, CHOIR, a.herd[0])).toEqual(OK);
    return { ...a, hero };
  };
  const marksOf = (a: ReturnType<typeof arena>) =>
    a.world.query(GroundMark).map((mark) => a.world.require(mark, GroundMark));

  it('strikes when the cast ends and then every one and a half seconds, on whoever is inside then', () => {
    const a = singing([at('mob.wolf', 0)]);
    const [wolf] = a.herd as [EntityId];
    expect(marksOf(a)).toMatchObject([{ again: { left: 3, everyMs: 1500 } }]);
    const ticks: number[] = [];
    a.sim.bus.on('skills.hit', ({ mark }) => {
      expect(mark).toBe(true);
      ticks.push(a.sim.clock.nowMs);
    });
    const from = a.sim.clock.nowMs;
    a.run(20);
    // The warning has landed; what follows is a mark of its own at the same place.
    expect(a.of('marks.ended')).toMatchObject([{ result: 'landed', hit: [wolf] }]);
    expect(marksOf(a)).toMatchObject([
      { landsMs: from + 2000 + 4500, pulses: { left: 3, everyMs: 1500, nextMs: from + 3500 } },
    ]);
    a.run(15);
    a.put(wolf, 9, 0);
    a.run(15);
    a.put(wolf, 0, 0);
    a.run(15);
    expect(ticks.map((ms) => ms - from)).toEqual([2000, 3500, 6500]);
    expect(a.of('marks.ended').at(-1)).toMatchObject({ result: 'over', hit: [wolf] });
    expect(marksOf(a)).toEqual([]);
    // It cost once.
    expect(a.of('skills.used')).toHaveLength(1);
  });

  it('hits its target and who fights already, never a sleeper, and of too many the nearest to the middle', () => {
    const a = singing([at('mob.wolf', 0), at('mob.wolf', 4), at('mob.wolf', 1), at('mob.wolf', 3)]);
    const [first, far, asleep, near] = a.herd;
    a.wake(a.hero, far!, near!);
    for (const mob of a.herd) a.hold(mob, mob);
    a.run(20);
    expect(a.of('marks.ended')[0]?.hit).toEqual([first, near]);
    expect(a.hp(asleep!)).toBe(1000);
  });

  it('goes on when its owner walks away, and ends with him', () => {
    const a = singing([at('mob.wolf', 0)]);
    a.run(20);
    a.order(MOVEMENT_COMMANDS.moveTo, a.hero, { x: HOME.x, z: HOME.z - 20, seq: 2 });
    a.run(15);
    expect(a.of('skills.hit')).toHaveLength(2);
    applyDamage(a.ctx, a.hero, 100_000, null);
    expect(a.of('marks.ended').at(-1)).toMatchObject({ result: 'cancelled', hit: [] });
    expect(marksOf(a)).toEqual([]);

    const b = singing([at('mob.wolf', 0)]);
    b.run(20);
    b.sim.enqueue({
      type: PRESENCE_COMMANDS.despawn,
      actor: null,
      payload: { characterId: 'hero', reason: 'leave' },
    });
    b.run(1);
    expect(marksOf(b)).toEqual([]);
  });

  it('a broken cast leaves nothing behind', () => {
    const a = singing([at('mob.wolf', 0)]);
    a.run(5);
    a.order(MOVEMENT_COMMANDS.moveTo, a.hero, { x: HOME.x, z: HOME.z - 20, seq: 2 });
    expect(castingOf(a.world, a.hero)).toBeNull();
    a.run(60);
    expect(marksOf(a)).toEqual([]);
    expect(a.of('skills.hit')).toEqual([]);
  });
});

describe('blink', () => {
  it('goes straight away from the selected living enemy, else where the character looks', () => {
    const a = arena([at('mob.wolf', 0)]);
    const [wolf] = a.herd as [EntityId];
    const hero = a.join('hero', 3, 0);
    a.order(COMBAT_COMMANDS.target, hero, { entityId: wolf });
    expect(a.use(hero, STEP)).toEqual(OK);
    expect(a.place(hero).x).toBeCloseTo(11);
    expect(a.of('skills.blinked')).toMatchObject([
      { entity: hero, skillId: STEP.id, from: { x: HOME.x + 3 }, to: { x: HOME.x + 11 } },
    ]);
    applyDamage(a.ctx, wolf, 100_000, hero);
    a.put(hero, 0, 3, 0);
    a.use(hero, STEP);
    expect(a.place(hero).z).toBeCloseTo(11);
  });

  it('ends before the first closed cell and never looks behind a wall; with one at the back nothing happens', () => {
    const a = arena([at('mob.wolf', 0)], (dx) => dx > 6 && dx < 7);
    const [wolf] = a.herd as [EntityId];
    const hero = a.join('hero', 3, 0);
    a.order(COMBAT_COMMANDS.target, hero, { entityId: wolf });
    a.use(hero, STEP);
    expect(a.place(hero).x).toBeGreaterThan(5.8);
    expect(a.place(hero).x).toBeLessThanOrEqual(6);
    const before = a.place(hero);
    a.use(hero, STEP);
    expect(a.place(hero).x - before.x).toBeLessThan(0.2);
  });

  it('gets out of a web and ends a walk; keys held down go on from the new place', () => {
    const a = arena([at('mob.wolf', 0)]);
    const [wolf] = a.herd as [EntityId];
    const hero = a.join('hero', 3, 0);
    a.hold(hero, wolf);
    expect(isRooted(a.world, hero)).toBe(true);
    a.order(COMBAT_COMMANDS.target, hero, { entityId: wolf });
    a.use(hero, STEP);
    expect(isRooted(a.world, hero)).toBe(false);
    expect(a.place(hero).x).toBeCloseTo(11);
    a.order(MOVEMENT_COMMANDS.steer, hero, { angle: 0, seq: 7 });
    a.put(hero, 3, 0);
    a.use(hero, STEP);
    expect(steerStateOf(a.world, hero)).toMatchObject({ seq: 7, active: true });
    a.run(2);
    expect(a.place(hero).x).toBeCloseTo(11);
    expect(a.place(hero).z).toBeGreaterThan(0.5);
    expect(a.of('movement.steer_ended')).toEqual([]);
    a.order(MOVEMENT_COMMANDS.moveTo, hero, { x: HOME.x, z: HOME.z + 20, seq: 8 });
    a.use(hero, STEP);
    expect(isMoving(a.world, hero)).toBe(false);
  });

  it('is no arrival: no shelter from marks and embers', () => {
    const a = arena([at('mob.wolf', 0)]);
    const [wolf] = a.herd as [EntityId];
    const hero = a.join('hero', -9, 0);
    a.world.remove(hero, HazardShelter);
    // Away from nobody, right into the middle of a mark.
    a.wake(hero, wolf);
    a.use(wolf, STOMP, hero);
    a.put(hero, -8, 0, Math.PI / 2);
    a.use(hero, STEP);
    expect(a.world.has(hero, HazardShelter)).toBe(false);
    a.run(21);
    expect(a.of('marks.ended')).toMatchObject([{ result: 'landed', hit: [hero] }]);
  });

  it('ends the auto-attack like a walk; out of a mark it goes on by itself', () => {
    const a = arena([at('mob.wolf', 0)]);
    const [wolf] = a.herd as [EntityId];
    const hero = a.join('hero', 5, 0);
    a.world.remove(hero, HazardShelter);
    a.order(COMBAT_COMMANDS.attack, hero, { entityId: wolf, seq: 1 });
    a.use(hero, STEP);
    expect(autoAttackTargetOf(a.world, hero)).toBeNull();
    a.run(30);
    expect(autoAttackTargetOf(a.world, hero)).toBeNull();

    a.put(wolf, 0, 0);
    a.put(hero, 2.5, 0);
    a.order(COMBAT_COMMANDS.attack, hero, { entityId: wolf, seq: 2 });
    a.put(wolf, 0, 0);
    a.put(hero, 2.5, 0);
    expect(a.use(wolf, STOMP, hero)).toEqual(OK);
    a.use(hero, STEP);
    expect(a.place(hero).x).toBeCloseTo(10.5);
    // Its reach (10.5 m) holds from here: at once, in the middle of the mark.
    a.run(1);
    expect(autoAttackTargetOf(a.world, hero)).toBe(wolf);
    expect(a.world.query(GroundMark)).toHaveLength(1);
    a.run(20);
    expect(a.of('marks.ended').at(-1)).toMatchObject({ result: 'landed', hit: [] });
  });

  it('on the way to another skill it leads nobody back to the one he hit before', () => {
    const a = arena([at('mob.wolf', 0), at('mob.wolf', 30)], undefined, 2);
    const [near, far] = a.herd as [EntityId, EntityId];
    const hero = a.join('hero', 1.5, 0);
    a.order(COMBAT_COMMANDS.attack, hero, { entityId: near, seq: 1 });
    a.order(SKILLS_COMMANDS.use, hero, { skillId: BOLT.id, targetId: far, seq: 2 });
    a.order(SKILLS_COMMANDS.use, hero, { skillId: STEP.id });
    expect(a.of('skills.approach_ended')).toMatchObject([{ end: 'cancelled' }]);
    expect(a.of('skills.blinked')).toHaveLength(1);
    expect(autoAttackTargetOf(a.world, hero)).toBeNull();
  });
});

it('the same seed gives the same fight', () => {
  const fight = () => {
    const a = arena([at('mob.bell', 0), at('mob.shield', 3), at('mob.wolf', 5)]);
    const hero = a.join('hero', 0, -9);
    const [bell, shield, wolf] = a.herd;
    a.wake(hero, bell!, shield!, wolf!);
    a.use(hero, CHAIN, bell);
    a.use(hero, OATH);
    a.use(hero, CHOIR, bell);
    a.run(40);
    a.use(bell!, BELL, hero);
    a.use(hero, STEP);
    a.use(hero, CHARGE, wolf);
    a.run(60);
    const now = a.sim.clock.nowMs;
    return JSON.stringify([
      a.of('skills.hit'),
      a.of('vitals.damaged'),
      cooldownsOf(a.world, hero, now),
    ]);
  };
  expect(fight()).toBe(fight());
});
