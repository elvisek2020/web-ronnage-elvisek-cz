/**
 * Scenarios for `skills` (docs/milestones/M7.md §6.1, §6.5) with the real modules spatial,
 * presence, movement, vitals, combat, effects, spawn, progression, skills, locomotion and rest (no
 * `ai`: mobs stand still): "given seed 42, an open test zone, a test fighter next to a test mob,
 * when ..., then ...". Never uses real game content.
 */
import type { ContentBundle, Skill } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { Command, EmittedEvent, EntityId, Simulation, TickReport } from '../../core';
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
  TEST_COMBAT_RULES,
  TEST_SKILL_RULES,
  testEffect,
} from '../../testing';
import { branchesModule } from '../branches';
import { AutoAttack, COMBAT_COMMANDS, combatModule } from '../combat';
import { effectsModule, effectsOf } from '../effects';
import { LOCOMOTION_COMMANDS, locomotionModule, runStateOf } from '../locomotion';
import { MovePath, MOVEMENT_COMMANDS, movementModule } from '../movement';
import { partyModule } from '../party';
import { findPlayerEntity, PRESENCE_COMMANDS, presenceModule } from '../presence';
import { grantXp, progressionModule } from '../progression';
import { REST_COMMANDS, restModule } from '../rest';
import { Position, spatialModule } from '../spatial';
import { Mob, SPAWN_COMMANDS, spawnModule } from '../spawn';
import { applyDamage, Dead, Health, Mana, spendMana, vitalsModule } from '../vitals';
import { gmModule } from '../gm';
import { hazardsModule } from '../hazards';
import { marksModule } from '../marks';
import {
  Casting,
  castingOf,
  cooldownsOf,
  isSkillReady,
  knownSkillsOf,
  SKILLS_COMMANDS,
  SKILLS_ERRORS,
  skillsModule,
  useSkill,
} from './index';

const MODULES = [
  spatialModule,
  presenceModule,
  movementModule,
  vitalsModule,
  combatModule,
  effectsModule,
  spawnModule,
  progressionModule,
  partyModule, // D1: progression asks it
  branchesModule,
  skillsModule,
  gmModule,
  hazardsModule,
  marksModule,
  locomotionModule,
  restModule,
];

const ZONE_ID = 'zone.test_glade';
const MOB_AT = { x: 60, z: 60 };
/** The fighter stands 2 m south of the mob (within 2.5 m strike reach). */
const NEAR = { x: 60, z: 58 };
const CHAR = 'char-hero';

const STRIKE = createTestSkill({
  id: 'skill.test_strike',
  mpCost: 5,
  cooldownS: 3,
  rangeM: 2.5,
  effects: [testEffect.damage(10, 1)],
});
const BOLT = createTestSkill({
  id: 'skill.test_bolt',
  mpCost: 10,
  castTimeS: 1.5,
  rangeM: 10,
  effects: [testEffect.damage(20, 1, 'magic')],
});
const GUARD = createTestSkill({
  id: 'skill.test_guard',
  target: 'self',
  mpCost: 4,
  cooldownS: 10,
  effects: [testEffect.buff([{ stat: 'pdef', factor: 1.5 }], 5)],
});
const MEND = createTestSkill({
  id: 'skill.test_mend',
  target: 'ally',
  mpCost: 3,
  rangeM: 10,
  effects: [testEffect.heal(10)],
});
const LATE = createTestSkill({
  id: 'skill.test_late',
  target: 'self',
  levelRequired: 3,
  effects: [testEffect.buff([{ stat: 'patk', factor: 1.2 }], 5)],
});
const COSTLY = createTestSkill({
  id: 'skill.test_costly',
  target: 'self',
  mpCost: 1000,
  effects: [testEffect.buff([{ stat: 'patk', factor: 1.2 }], 5)],
});
/** A skill no class lists (a mob's). */
const FOREIGN = createTestSkill({
  id: 'skill.test_foreign',
  effects: [testEffect.damage(1)],
});
const ALL_SKILLS: Skill[] = [STRIKE, BOLT, GUARD, MEND, LATE, COSTLY, FOREIGN];

interface Setup {
  mobHp?: number;
  /** Deterministic rolls: no miss, no crit, no variance. */
  exact?: boolean;
  /** `balance.skills` overrides. */
  skills?: Partial<ContentBundle['balance']['skills']>;
  /** Extra skills appended to the class list. */
  classSkills?: Skill['id'][];
  extraSkills?: Skill[];
  seed?: number;
}

function newSim(setup: Setup = {}): Simulation {
  const template = createTestMob({
    id: 'mob.test_boar',
    stats: { hp: setup.mobHp ?? 500, pdef: 5, mdef: 5 },
    ai: { type: 'passive', aggro_range: 0 },
  });
  const cls = createTestClass({
    id: 'class.test_fighter',
    zoneId: ZONE_ID,
    baseHp: 1000,
    baseMp: 100,
    combat: { patk: 20, pdef: 10, matk: 20, mdef: 10, atk_speed: 1, attack_range: 2 },
    skills: [
      STRIKE.id,
      BOLT.id,
      GUARD.id,
      MEND.id,
      LATE.id,
      COSTLY.id,
      ...(setup.classSkills ?? []),
    ],
  });
  const zone = {
    ...createTestZone({ id: ZONE_ID, spawn: { x: 10, z: 10 }, size: { width: 200, depth: 200 } }),
    spawns: [{ mob: template.id, count: 1, center: MOB_AT, radius: 0 }],
  };
  const base = createTestContent();
  const exact = setup.exact === true;
  const skills = [...ALL_SKILLS, ...(setup.extraSkills ?? [])];
  return createTestSimulation({
    modules: MODULES,
    seed: setup.seed ?? 42,
    content: createTestContent({
      zones: { [zone.id]: zone },
      classes: { [cls.id]: cls },
      mobs: { [template.id]: template },
      skills: Object.fromEntries(skills.map((s) => [s.id, s])),
      balance: {
        ...base.balance,
        combat: exact
          ? { ...TEST_COMBAT_RULES, miss_chance: 0, crit_chance: 0, damage_variance: 0 }
          : TEST_COMBAT_RULES,
        skills: {
          ...TEST_SKILL_RULES,
          ...(exact ? { miss_chance: 0, magic_crit_chance: 0, heal_variance: 0 } : {}),
          ...setup.skills,
        },
      },
    }),
  });
}

const spawnPlayer = (at: { x: number; z: number }, characterId = CHAR, level = 1): Command => ({
  type: PRESENCE_COMMANDS.spawn,
  actor: null,
  payload: {
    characterId,
    name: characterId,
    classId: 'class.test_fighter',
    zoneId: ZONE_ID,
    position: { x: at.x, z: at.z, heading: 0 },
    progress: { level, xp: 0, sp: 0 },
  },
});

/** Populates the zone and spawns the fighter in the first tick. */
function start(
  sim: Simulation,
  at: { x: number; z: number } = NEAR,
  level = 1,
): { mob: EntityId; player: EntityId } {
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE_ID } });
  sim.enqueue(spawnPlayer(at, CHAR, level));
  const report = sim.step();
  expect(report.commands.map((c) => c.result)).toEqual([{ ok: true }, { ok: true }]);
  return {
    mob: sim.world.query(Mob)[0] as EntityId,
    player: findPlayerEntity(sim.world, CHAR) as EntityId,
  };
}

const use = (actor: EntityId | null, skillId: string, targetId?: EntityId, seq?: number) => ({
  type: SKILLS_COMMANDS.use,
  actor,
  payload: {
    skillId,
    ...(targetId === undefined ? {} : { targetId }),
    ...(seq === undefined ? {} : { seq }),
  },
});

/** Enqueues one command, steps once, returns the report. */
function step(sim: Simulation, command: Command): TickReport {
  sim.enqueue(command);
  return sim.step();
}

function resultOf(report: TickReport) {
  return report.commands[0]?.result;
}

function ofType<K extends EmittedEvent['type']>(events: EmittedEvent[], type: K) {
  return events.filter((e): e is Extract<EmittedEvent, { type: K }> => e.type === type);
}

const mpOf = (sim: Simulation, e: EntityId) => sim.world.require(e, Mana).mp;
const hpOf = (sim: Simulation, e: EntityId) => sim.world.require(e, Health).hp;

describe('skills: queries', () => {
  it('knows the class skills up to the level, in class order', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    const ctx = contextOf(sim);
    expect(knownSkillsOf(ctx, player)).toEqual([STRIKE.id, BOLT.id, GUARD.id, MEND.id, COSTLY.id]);
    expect(knownSkillsOf(ctx, mob)).toEqual([]);
    expect(knownSkillsOf(ctx, 9999)).toEqual([]);
    expect(cooldownsOf(sim.world, player, sim.clock.nowMs)).toEqual({
      gcdMs: 0,
      gcdTotalMs: 0,
      entries: [],
    });
    expect(castingOf(sim.world, player)).toBeNull();
  });
});

describe('skills: rejections in check order (M7.md §6.1.2)', () => {
  it('refuses a bad payload, then a missing actor', () => {
    const sim = newSim();
    const { player } = start(sim);
    expect(
      resultOf(step(sim, { type: SKILLS_COMMANDS.use, actor: player, payload: { skillId: 5 } })),
    ).toEqual({ ok: false, reason: SKILLS_ERRORS.invalid_payload });
    expect(
      resultOf(
        step(sim, {
          type: SKILLS_COMMANDS.use,
          actor: player,
          payload: { skillId: STRIKE.id, extra: 1 },
        }),
      ),
    ).toEqual({ ok: false, reason: SKILLS_ERRORS.invalid_payload });
    expect(resultOf(step(sim, use(null, STRIKE.id)))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.invalid_actor,
    });
    expect(resultOf(step(sim, use(9999, STRIKE.id)))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.invalid_actor,
    });
  });

  it('refuses unknown skills and skills of no own class list', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    expect(resultOf(step(sim, use(player, 'skill.nope', mob)))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.unknown_skill,
    });
    expect(resultOf(step(sim, use(player, FOREIGN.id, mob)))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.unknown_skill,
    });
  });

  it('refuses a skill above the level, then while dead (level before dead)', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    expect(resultOf(step(sim, use(player, LATE.id)))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.level_too_low,
    });
    applyDamage(contextOf(sim), player, 100_000, mob);
    expect(resultOf(step(sim, use(player, LATE.id)))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.level_too_low,
    });
    expect(resultOf(step(sim, use(player, GUARD.id)))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.dead,
    });
  });

  it('refuses while casting, then on cooldown, then without mana', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    expect(resultOf(step(sim, use(player, BOLT.id, mob)))).toEqual({ ok: true });
    // Casting beats the running GCD.
    expect(resultOf(step(sim, use(player, GUARD.id)))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.casting,
    });
    runTicks(sim, 20);
    expect(castingOf(sim.world, player)).toBeNull();
    expect(resultOf(step(sim, use(player, GUARD.id)))).toEqual({ ok: true });
    runTicks(sim, 10);
    // GCD over, own cooldown (10 s) still running; costly would also be no_mana -> cooldown first.
    expect(resultOf(step(sim, use(player, GUARD.id)))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.cooldown,
    });
    expect(resultOf(step(sim, use(player, COSTLY.id)))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.no_mana,
    });
  });

  it('refuses target problems: no_target, not_found, invalid_target, target_dead', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    sim.enqueue(spawnPlayer({ x: 61, z: 58 }, 'char-friend'));
    sim.step();
    const friend = findPlayerEntity(sim.world, 'char-friend') as EntityId;
    const cases: [Command, string][] = [
      [use(player, STRIKE.id), SKILLS_ERRORS.no_target],
      [use(player, STRIKE.id, 9999), SKILLS_ERRORS.not_found],
      [use(player, STRIKE.id, player), SKILLS_ERRORS.invalid_target],
      [use(player, STRIKE.id, friend), SKILLS_ERRORS.invalid_target],
      [use(player, MEND.id, mob), SKILLS_ERRORS.invalid_target],
      [use(player, MEND.id, 9999), SKILLS_ERRORS.not_found],
    ];
    for (const [command, reason] of cases) {
      expect(resultOf(step(sim, command))).toEqual({ ok: false, reason });
    }
    applyDamage(contextOf(sim), mob, 100_000, player);
    applyDamage(contextOf(sim), friend, 100_000, mob);
    expect(resultOf(step(sim, use(player, STRIKE.id, mob)))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.target_dead,
    });
    expect(resultOf(step(sim, use(player, MEND.id, friend)))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.target_dead,
    });
  });

  it('without balance.skills.approach_max_s refuses out of range and accepts at range + tolerance', () => {
    const sim = newSim();
    // 3.1 m away > 2.5 + 0.5.
    const { player, mob } = start(sim, { x: 60, z: 56.9 });
    const report = step(sim, use(player, STRIKE.id, mob));
    expect(resultOf(report)).toEqual({ ok: false, reason: SKILLS_ERRORS.out_of_range });
    expect(sim.world.has(player, MovePath)).toBe(false);
    expect(ofType(report.events, 'movement.started')).toEqual([]);
    sim.world.add(player, Position, { x: 60, z: 57, heading: 0 });
    expect(resultOf(step(sim, use(player, STRIKE.id, mob)))).toEqual({ ok: true });
  });

  it('spends nothing and starts no cooldown on a rejection', () => {
    const sim = newSim();
    const { player } = start(sim);
    const mp = mpOf(sim, player);
    step(sim, use(player, STRIKE.id));
    expect(mpOf(sim, player)).toBe(mp);
    expect(isSkillReady(sim.world, player, STRIKE.id, sim.clock.nowMs)).toBe(true);
  });
});

describe('skills: instant damage', () => {
  it('hits with the skill formula, pays MP, starts the cooldown and faces the target', () => {
    const sim = newSim({ exact: true });
    const { player, mob } = start(sim);
    sim.world.add(player, Position, { ...NEAR, heading: Math.PI });
    const mp = mpOf(sim, player);
    const report = step(sim, use(player, STRIKE.id, mob, 7));
    expect(resultOf(report)).toEqual({ ok: true });
    // (10 + 20 × 1) × 50 / (50 + 5) = 27.27 -> 27.
    const hits = ofType(report.events, 'skills.hit');
    expect(hits.map((e) => e.payload)).toEqual([
      {
        src: player,
        dst: mob,
        skillId: STRIKE.id,
        dmg: 27,
        crit: false,
        miss: false,
        killed: false,
      },
    ]);
    expect(hpOf(sim, mob)).toBe(500 - 27);
    expect(mpOf(sim, player)).toBe(mp - 5);
    expect(ofType(report.events, 'skills.used').map((e) => e.payload)).toEqual([
      { entity: player, skillId: STRIKE.id, target: mob, seq: 7 },
    ]);
    // skills.used comes before the hit.
    const types = report.events.map((e) => e.type);
    expect(types.indexOf('skills.used')).toBeLessThan(types.indexOf('skills.hit'));
    expect(types.indexOf('skills.hit')).toBeLessThan(types.indexOf('vitals.damaged'));
    expect(sim.world.require(player, Position).heading).toBeCloseTo(0);
    expect(cooldownsOf(sim.world, player, sim.clock.nowMs)).toEqual({
      gcdMs: 1000,
      gcdTotalMs: 1000,
      entries: [{ skillId: STRIKE.id, remainingMs: 3000, totalMs: 3000 }],
    });
  });

  it('draws exactly three rng values per damage effect', () => {
    const a = newSim();
    const b = newSim();
    const sa = start(a);
    start(b);
    step(a, use(sa.player, STRIKE.id, sa.mob));
    b.step();
    b.rng.next();
    b.rng.next();
    b.rng.next();
    expect(a.rng.next()).toBe(b.rng.next());
  });

  it('a miss deals no damage but marks both in combat', () => {
    const sim = newSim({ skills: { miss_chance: 1 } });
    const { player, mob } = start(sim);
    const report = step(sim, use(player, STRIKE.id, mob));
    const hit = ofType(report.events, 'skills.hit')[0]?.payload;
    expect(hit).toMatchObject({ miss: true, dmg: 0, killed: false });
    expect(hpOf(sim, mob)).toBe(500);
    expect(ofType(report.events, 'vitals.damaged')).toEqual([]);
  });

  it('a killing skill hit credits the caster (spawn.mob_killed + XP)', () => {
    const sim = newSim({ exact: true, mobHp: 20 });
    const { player, mob } = start(sim);
    const report = step(sim, use(player, STRIKE.id, mob));
    expect(ofType(report.events, 'skills.hit')[0]?.payload).toMatchObject({ killed: true });
    expect(sim.world.has(mob, Dead)).toBe(true);
    expect(ofType(report.events, 'spawn.mob_killed')[0]?.payload).toMatchObject({
      entity: mob,
      killer: player,
    });
    expect(ofType(report.events, 'progression.xp_gained')[0]?.payload).toMatchObject({
      entity: player,
      xp: 10,
    });
  });

  it('delays the next auto-attack swing so a skill and a swing never share a tick', () => {
    const sim = newSim({ exact: true });
    const { player, mob } = start(sim);
    step(sim, { type: COMBAT_COMMANDS.attack, actor: player, payload: { entityId: mob } });
    runTicks(sim, 9); // the swing timer is ready again in the next tick
    const report = step(sim, use(player, STRIKE.id, mob));
    expect(ofType(report.events, 'skills.hit')).toHaveLength(1);
    expect(ofType(report.events, 'combat.attack_resolved')).toEqual([]);
    expect(ofType(sim.step().events, 'combat.attack_resolved')).toHaveLength(1);
    expect(sim.world.has(player, AutoAttack)).toBe(true);
  });
});

describe('skills: global cooldown and cooldowns', () => {
  it('the GCD blocks every skill for exactly gcd_s', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    expect(resultOf(step(sim, use(player, GUARD.id)))).toEqual({ ok: true });
    runTicks(sim, 8);
    expect(resultOf(step(sim, use(player, STRIKE.id, mob)))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.cooldown,
    });
    // 10 ticks = 1000 ms after the use.
    expect(resultOf(step(sim, use(player, STRIKE.id, mob)))).toEqual({ ok: true });
  });

  it('the own cooldown blocks the same skill for exactly cooldown_s', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    expect(resultOf(step(sim, use(player, STRIKE.id, mob)))).toEqual({ ok: true });
    runTicks(sim, 28);
    expect(resultOf(step(sim, use(player, STRIKE.id, mob)))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.cooldown,
    });
    expect(resultOf(step(sim, use(player, STRIKE.id, mob)))).toEqual({ ok: true });
  });

  it('skills.restore_cooldowns re-applies carried cooldowns (trusted, after a rejoin)', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    const restore = {
      type: SKILLS_COMMANDS.restoreCooldowns,
      actor: player,
      payload: {
        gcdMs: 0,
        gcdTotalMs: 0,
        entries: [
          { skillId: STRIKE.id, remainingMs: 1500, totalMs: 3000 },
          { skillId: GUARD.id, remainingMs: 0, totalMs: 3000 },
        ],
      },
    };
    expect(resultOf(step(sim, restore))).toEqual({ ok: true });
    const now = sim.clock.nowMs;
    expect(cooldownsOf(sim.world, player, now).entries).toEqual([
      { skillId: STRIKE.id, remainingMs: 1500, totalMs: 3000 },
    ]);
    expect(isSkillReady(sim.world, player, GUARD.id, now)).toBe(true);
    expect(resultOf(step(sim, use(player, STRIKE.id, mob)))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.cooldown,
    });
    runTicks(sim, 13);
    expect(resultOf(step(sim, use(player, STRIKE.id, mob)))).toEqual({ ok: true });
    // A shorter carried cooldown never shortens a running one; bad payloads are refused.
    step(sim, { ...restore, payload: { ...restore.payload, entries: [] } });
    expect(cooldownsOf(sim.world, player, sim.clock.nowMs).entries.map((e) => e.skillId)).toEqual([
      STRIKE.id,
    ]);
    expect(resultOf(step(sim, { ...restore, payload: { entries: 'x' } }))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.invalid_payload,
    });
    expect(resultOf(step(sim, { ...restore, actor: null }))).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.invalid_actor,
    });
  });
});

describe('skills: casts', () => {
  it('completes after exactly cast_time_s and spends MP only then', () => {
    const sim = newSim({ exact: true });
    const { player, mob } = start(sim);
    const mp = mpOf(sim, player);
    const started = step(sim, use(player, BOLT.id, mob, 3));
    const startMs = started.nowMs;
    expect(ofType(started.events, 'skills.cast_started').map((e) => e.payload)).toEqual([
      { entity: player, skillId: BOLT.id, target: mob, castMs: 1500, seq: 3 },
    ]);
    expect(castingOf(sim.world, player)).toEqual({
      skillId: BOLT.id,
      target: mob,
      startedMs: startMs,
      endsMs: startMs + 1500,
      seq: 3,
    });
    expect(cooldownsOf(sim.world, player, startMs).gcdMs).toBe(1000);
    const during = runTicks(sim, 14);
    expect(ofType(eventLog(during), 'skills.cast_ended')).toEqual([]);
    expect(mpOf(sim, player)).toBe(mp);
    const done = sim.step();
    expect(done.nowMs).toBe(startMs + 1500);
    expect(ofType(done.events, 'skills.cast_ended').map((e) => e.payload)).toEqual([
      { entity: player, skillId: BOLT.id, result: 'completed' },
    ]);
    // Magic: (20 + 20 × 1) × 50 / (50 + 5) = 36.36 -> 36.
    expect(ofType(done.events, 'skills.hit')[0]?.payload).toMatchObject({ dmg: 36, src: player });
    expect(mpOf(sim, player)).toBe(mp - 10);
    expect(sim.world.has(player, Casting)).toBe(false);
  });

  it('stops the path and steering when the cast starts, without interrupting itself', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    step(sim, { type: MOVEMENT_COMMANDS.moveTo, actor: player, payload: { x: 60, z: 54 } });
    expect(sim.world.has(player, MovePath)).toBe(true);
    const report = step(sim, use(player, BOLT.id, mob));
    expect(resultOf(report)).toEqual({ ok: true });
    expect(sim.world.has(player, MovePath)).toBe(false);
    expect(ofType(report.events, 'skills.cast_ended')).toEqual([]);
    expect(sim.world.has(player, Casting)).toBe(true);
  });

  const interrupts: [string, (sim: Simulation, player: EntityId, mob: EntityId) => void, string][] =
    [
      [
        'own move_to',
        (sim, p) =>
          sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: p, payload: { x: 50, z: 50 } }),
        'moved',
      ],
      [
        'own steering',
        (sim, p) =>
          sim.enqueue({ type: MOVEMENT_COMMANDS.steer, actor: p, payload: { angle: 0, seq: 1 } }),
        'moved',
      ],
      [
        'own stop',
        (sim, p) => sim.enqueue({ type: MOVEMENT_COMMANDS.stop, actor: p, payload: {} }),
        'moved',
      ],
      [
        'own attack',
        (sim, p, m) =>
          sim.enqueue({ type: COMBAT_COMMANDS.attack, actor: p, payload: { entityId: m } }),
        'moved',
      ],
      [
        'sitting down',
        (sim, p) => sim.enqueue({ type: REST_COMMANDS.sit, actor: p, payload: { sit: true } }),
        'moved',
      ],
      ['caster death', (sim, p, m) => applyDamage(contextOf(sim), p, 100_000, m), 'died'],
      ['target death', (sim, p, m) => applyDamage(contextOf(sim), m, 100_000, p), 'target_lost'],
      ['target destroyed', (sim, _p, m) => sim.world.destroyEntity(m), 'target_lost'],
    ];

  for (const [name, act, reason] of interrupts) {
    it(`is interrupted by ${name} (${reason}): no MP spent, no cooldown, GCD keeps running`, () => {
      const sim = newSim();
      const { player, mob } = start(sim);
      const mp = mpOf(sim, player);
      step(sim, use(player, BOLT.id, mob));
      runTicks(sim, 3);
      act(sim, player, mob);
      const reports = runTicks(sim, 20);
      const ended = ofType(eventLog(reports), 'skills.cast_ended');
      expect(ended.map((e) => e.payload)).toEqual([
        { entity: player, skillId: BOLT.id, result: 'interrupted', reason },
      ]);
      expect(ofType(eventLog(reports), 'skills.used')).toEqual([]);
      expect(sim.world.has(player, Casting)).toBe(false);
      if (reason !== 'died') expect(mpOf(sim, player)).toBe(mp);
      expect(sim.world.get(player, Casting)).toBeUndefined();
    });
  }

  it('the GCD keeps running after an interrupt; the skill has no cooldown', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    const started = step(sim, use(player, BOLT.id, mob));
    step(sim, { type: MOVEMENT_COMMANDS.stop, actor: player, payload: {} });
    const now = sim.clock.nowMs;
    expect(cooldownsOf(sim.world, player, now)).toEqual({
      gcdMs: started.nowMs + 1000 - now,
      gcdTotalMs: 1000,
      entries: [],
    });
  });

  it('is interrupted at completion when the target is out of range', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    const mp = mpOf(sim, player);
    step(sim, use(player, BOLT.id, mob));
    sim.world.add(mob, Position, { x: 60, z: 80, heading: 0 });
    const ended = ofType(eventLog(runTicks(sim, 15)), 'skills.cast_ended');
    expect(ended.map((e) => e.payload.reason)).toEqual(['out_of_range']);
    expect(mpOf(sim, player)).toBe(mp);
  });

  it('is interrupted at completion without enough MP', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    step(sim, use(player, BOLT.id, mob));
    spendMana(contextOf(sim), player, mpOf(sim, player) - 5);
    const ended = ofType(eventLog(runTicks(sim, 15)), 'skills.cast_ended');
    expect(ended.map((e) => e.payload.reason)).toEqual(['no_mana']);
    // Nothing spent (only regeneration added a little).
    expect(mpOf(sim, player)).toBeGreaterThanOrEqual(5);
    expect(mpOf(sim, player)).toBeLessThan(10);
  });

  it('is not interrupted by damage (interrupt_on_damage false)', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    step(sim, use(player, BOLT.id, mob));
    runTicks(sim, 2);
    applyDamage(contextOf(sim), player, 5, mob);
    const ended = ofType(eventLog(runTicks(sim, 13)), 'skills.cast_ended');
    expect(ended.map((e) => e.payload.result)).toEqual(['completed']);
  });

  it('is interrupted by damage when interrupt_on_damage is on', () => {
    const sim = newSim({ skills: { interrupt_on_damage: true } });
    const { player, mob } = start(sim);
    step(sim, use(player, BOLT.id, mob));
    applyDamage(contextOf(sim), player, 5, mob);
    const ended = ofType(eventLog(runTicks(sim, 15)), 'skills.cast_ended');
    expect(ended.map((e) => e.payload.reason)).toEqual(['damaged']);
  });

  it('resumes the stopped auto-attack after a completed cast', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    step(sim, { type: COMBAT_COMMANDS.attack, actor: player, payload: { entityId: mob } });
    const started = step(sim, use(player, BOLT.id, mob));
    expect(ofType(started.events, 'combat.auto_attack_stopped')[0]?.payload).toMatchObject({
      entity: player,
      reason: 'command',
    });
    expect(sim.world.has(player, AutoAttack)).toBe(false);
    const reports = runTicks(sim, 15);
    const log = eventLog(reports);
    expect(ofType(log, 'combat.auto_attack_started').map((e) => e.payload)).toEqual([
      { entity: player, target: mob },
    ]);
    expect(sim.world.get(player, AutoAttack)?.target).toBe(mob);
    // No swing while casting.
    const swingsDuring = ofType(eventLog(reports.slice(0, 14)), 'combat.attack_resolved');
    expect(swingsDuring).toEqual([]);
  });

  it('does not resume the auto-attack after an interrupted cast', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    step(sim, { type: COMBAT_COMMANDS.attack, actor: player, payload: { entityId: mob } });
    step(sim, use(player, BOLT.id, mob));
    step(sim, { type: MOVEMENT_COMMANDS.stop, actor: player, payload: {} });
    runTicks(sim, 20);
    expect(sim.world.has(player, AutoAttack)).toBe(false);
  });

  it('does not resume the auto-attack when the selection is cleared during the cast', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    step(sim, { type: COMBAT_COMMANDS.target, actor: player, payload: { entityId: mob } });
    step(sim, { type: COMBAT_COMMANDS.attack, actor: player, payload: { entityId: mob } });
    step(sim, use(player, BOLT.id, mob));
    const cleared = step(sim, {
      type: COMBAT_COMMANDS.target,
      actor: player,
      payload: { entityId: null },
    });
    expect(ofType(cleared.events, 'combat.target_cleared').map((e) => e.payload)).toEqual([
      { entity: player },
    ]);
    // The cast itself keeps running and completes.
    expect(castingOf(sim.world, player)?.skillId).toBe(BOLT.id);
    const log = eventLog(runTicks(sim, 20));
    expect(ofType(log, 'skills.cast_ended').map((e) => e.payload.result)).toEqual(['completed']);
    expect(ofType(log, 'combat.auto_attack_started')).toEqual([]);
    expect(sim.world.has(player, AutoAttack)).toBe(false);
  });
});

describe('skills: heals and self skills', () => {
  it('an ally skill without a target lands on the caster', () => {
    const sim = newSim({ exact: true });
    const { player, mob } = start(sim);
    applyDamage(contextOf(sim), player, 50, mob);
    const report = step(sim, use(player, MEND.id));
    expect(resultOf(report)).toEqual({ ok: true });
    expect(ofType(report.events, 'skills.healed').map((e) => e.payload)).toEqual([
      { src: player, dst: player, skillId: MEND.id, amount: 10 },
    ]);
    expect(hpOf(sim, player)).toBe(1000 - 50 + 10);
  });

  it('heals another player in range; a full-HP heal emits no skills.healed', () => {
    const sim = newSim({ exact: true });
    const { player, mob } = start(sim);
    sim.enqueue(spawnPlayer({ x: 62, z: 58 }, 'char-friend'));
    sim.step();
    const friend = findPlayerEntity(sim.world, 'char-friend') as EntityId;
    const full = step(sim, use(player, MEND.id, friend));
    expect(resultOf(full)).toEqual({ ok: true });
    expect(ofType(full.events, 'skills.healed')).toEqual([]);
    runTicks(sim, 10);
    applyDamage(contextOf(sim), friend, 30, mob);
    const healed = step(sim, use(player, MEND.id, friend));
    expect(ofType(healed.events, 'skills.healed')[0]?.payload).toMatchObject({
      dst: friend,
      amount: 10,
    });
  });

  it('a self buff lands on the caster and ignores a target id', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    expect(resultOf(step(sim, use(player, GUARD.id, mob)))).toEqual({ ok: true });
    expect(effectsOf(sim.world, player).map((e) => e.key)).toEqual([`${GUARD.id}#0`]);
    expect(effectsOf(sim.world, mob)).toEqual([]);
  });
});

describe('skills: sitting and running', () => {
  it('using a skill stands a seated character up (action)', () => {
    const sim = newSim();
    const { player } = start(sim);
    step(sim, { type: REST_COMMANDS.sit, actor: player, payload: { sit: true } });
    const report = step(sim, use(player, GUARD.id));
    expect(ofType(report.events, 'rest.sit_changed').map((e) => e.payload)).toEqual([
      { entity: player, sitting: false, reason: 'action' },
    ]);
  });

  it('a skill hit (even a miss) on a seated character stands it up (attacked)', () => {
    const sim = newSim();
    const { player } = start(sim);
    sim.enqueue(spawnPlayer({ x: 61, z: 58 }, 'char-friend'));
    sim.step();
    const friend = findPlayerEntity(sim.world, 'char-friend') as EntityId;
    step(sim, { type: REST_COMMANDS.sit, actor: friend, payload: { sit: true } });
    // Players cannot hit players: emit the hit event directly (what a mob skill would emit).
    sim.bus.emit('skills.hit', {
      src: player,
      dst: friend,
      skillId: STRIKE.id,
      dmg: 0,
      crit: false,
      miss: true,
      killed: false,
    });
    const changes = ofType(sim.step().events, 'rest.sit_changed');
    expect(changes.map((e) => e.payload)).toEqual([
      { entity: friend, sitting: false, reason: 'attacked' },
    ]);
  });
});

describe('skills: running lockout', () => {
  it('a skill hit (also a miss) locks running for the caster', () => {
    const sim = newSim({ skills: { miss_chance: 1 } });
    const { player, mob } = start(sim);
    step(sim, { type: LOCOMOTION_COMMANDS.setRun, actor: player, payload: { run: true } });
    expect(runStateOf(sim.world, sim.clock.nowMs, player)).toMatchObject({ locked: false });
    const report = step(sim, use(player, STRIKE.id, mob));
    expect(ofType(report.events, 'skills.hit')[0]?.payload.miss).toBe(true);
    expect(runStateOf(sim.world, sim.clock.nowMs, player)).toEqual({
      run: true,
      locked: true,
      active: false,
    });
  });
});

describe('skills: learned on level-up', () => {
  it('emits skills.learned with the skills that became known', () => {
    const sim = newSim();
    const { player } = start(sim);
    // xp_to_next: 100 (1 -> 2), 400 (2 -> 3).
    grantXp(contextOf(sim), player, 100, 0, null);
    const quiet = sim.step();
    expect(ofType(quiet.events, 'skills.learned')).toEqual([]);
    grantXp(contextOf(sim), player, 400, 0, null);
    const report = sim.step();
    expect(ofType(report.events, 'skills.learned').map((e) => e.payload)).toEqual([
      { entity: player, skillIds: [LATE.id], level: 3 },
    ]);
    expect(knownSkillsOf(contextOf(sim), player)).toContain(LATE.id);
    expect(resultOf(step(sim, use(player, LATE.id)))).toEqual({ ok: true });
  });
});

describe('skills: useSkill for mobs', () => {
  it('lets a mob use a template skill without MP or level rules', () => {
    const web = createTestSkill({
      id: 'skill.test_web',
      levelRequired: 5,
      mpCost: 50,
      rangeM: 8,
      effects: [testEffect.debuff([], 2, true)],
    });
    const template = createTestMob({
      id: 'mob.test_weaver',
      skills: [web.id],
      ai: { type: 'passive', aggro_range: 0 },
    });
    const cls = createTestClass({ id: 'class.test_fighter', zoneId: ZONE_ID });
    const zone = {
      ...createTestZone({ id: ZONE_ID, spawn: { x: 10, z: 10 }, size: { width: 200, depth: 200 } }),
      spawns: [{ mob: template.id, count: 1, center: MOB_AT, radius: 0 }],
    };
    const sim = createTestSimulation({
      modules: MODULES,
      content: createTestContent({
        zones: { [zone.id]: zone },
        classes: { [cls.id]: cls },
        mobs: { [template.id]: template },
        skills: { [web.id]: web },
      }),
    });
    const { player, mob } = start(sim, { x: 60, z: 55 });
    const ctx = contextOf(sim);
    expect(knownSkillsOf(ctx, mob)).toEqual([web.id]);
    expect(useSkill(ctx, mob, web.id, { targetId: player })).toEqual({ ok: true });
    expect(effectsOf(sim.world, player).map((e) => e.root)).toEqual([true]);
    expect(useSkill(ctx, mob, web.id, { targetId: player })).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.cooldown,
    });
    // A player cannot use the mob's skill.
    expect(useSkill(ctx, player, web.id, { targetId: mob })).toEqual({
      ok: false,
      reason: SKILLS_ERRORS.unknown_skill,
    });
  });
});
