/**
 * M7 sim-runner: the skill invariants (src/invariants.ts) and the `skills` scenario
 * (src/skills-scenario.ts, docs/milestones/M7.md §7.4). The invariants are tested on hand-set
 * components and synthetic reports; the scenario runs the real content through GAME_MODULES.
 */
import { resolve } from 'node:path';
import { checkContent, formatIssues } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import {
  ActiveEffects,
  Casting,
  GAME_MODULES,
  InZone,
  Mana,
  MovePath,
  Position,
  SkillApproach,
  Steer,
  type ActiveEffect,
  type EmittedEvent,
  type EntityId,
  type Simulation,
  type TickReport,
} from '@ronnage/sim';
import { createTestSimulation } from '@ronnage/sim/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_INVARIANTS, runSimulation, type Invariant } from './index';
import { createSkillInvariants } from './invariants';
import { createScenario } from './create-scenario';
import { scenarioInvariants, type SkillStats } from './scenario';
import {
  createSkillsScenario,
  evaluateSkills,
  formatSkillStats,
  skillClasses,
} from './skills-scenario';
import { OPEN_ZONE, testContent } from './testing';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');

let real: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(formatIssues(result.issues));
  real = result.bundle;
}, 60_000);

const report = (tick: number, events: EmittedEvent[] = [], tickMs = 100): TickReport => ({
  tick,
  nowMs: tick * tickMs,
  commands: [],
  events,
});

function setup(): { sim: Simulation; invariant: (id: string) => Invariant } {
  const sim = createTestSimulation({ modules: GAME_MODULES, content: real });
  const invariants = createSkillInvariants(real);
  const invariant = (id: string): Invariant => {
    const found = invariants.find((i) => i.id === id);
    if (!found) throw new Error(`no invariant ${id}`);
    return found;
  };
  return { sim, invariant };
}

function place(sim: Simulation): EntityId {
  const entity = sim.world.createEntity();
  sim.world.add(entity, Position, { x: 1, z: 1, heading: 0 });
  sim.world.add(entity, InZone, { zoneId: OPEN_ZONE.id });
  return entity;
}

const used = (entity: EntityId, skillId: string): EmittedEvent => ({
  type: 'skills.used',
  payload: { entity, skillId, target: entity, seq: 0 },
});
const castStarted = (entity: EntityId, skillId: string): EmittedEvent => ({
  type: 'skills.cast_started',
  payload: { entity, skillId, target: entity, castMs: 1500, seq: 0 },
});

describe('createSkillInvariants', () => {
  it('returns the skill invariants as fresh instances, part of every scenario', () => {
    const a = createSkillInvariants(real);
    expect(a.map((i) => i.id)).toEqual([
      'mp_non_negative',
      'cooldown_respected',
      'effects_capped',
      'cast_not_moving',
      'skill_approach_valid',
    ]);
    expect(createSkillInvariants(real)[1]).not.toBe(a[1]);
    const ids = scenarioInvariants(testContent()).map((i) => i.id);
    for (const id of a.map((i) => i.id)) expect(ids).toContain(id);
  });
});

describe('mp_non_negative', () => {
  it('accepts mana in 0..maxMp and flags negative, too high or non-finite mana', () => {
    const { sim, invariant } = setup();
    const check = () => invariant('mp_non_negative').check(sim, report(1));
    const a = place(sim);
    sim.world.add(a, Mana, { mp: 0, maxMp: 40 });
    const b = place(sim);
    sim.world.add(b, Mana, { mp: 40, maxMp: 40 });
    expect(check()).toBeNull();
    const negative = place(sim);
    sim.world.add(negative, Mana, { mp: -1, maxMp: 40 });
    const over = place(sim);
    sim.world.add(over, Mana, { mp: 41, maxMp: 40 });
    const nan = place(sim);
    sim.world.add(nan, Mana, { mp: Number.NaN, maxMp: 40 });
    expect(check()).toBe(
      `invalid mana: #${negative} mp -1.000 of 40.000; #${over} mp 41.000 of 40.000; #${nan} mp NaN of 40.000`,
    );
  });
});

describe('cooldown_respected', () => {
  // Real content: heavy_blow instant (cooldown 6 s), iron_skin instant (20 s), spark_rune cast
  // 1.5 s (cooldown 2 s), gcd 1 s.
  const fresh = () => setup().invariant('cooldown_respected');
  const sim = {} as Simulation;

  it('accepts uses spaced by the cooldown and starts spaced by the GCD', () => {
    const invariant = fresh();
    expect(invariant.check(sim, report(10, [used(1, 'skill.heavy_blow')]))).toBeNull();
    expect(invariant.check(sim, report(20, [used(1, 'skill.iron_skin')]))).toBeNull();
    expect(invariant.check(sim, report(70, [used(1, 'skill.heavy_blow')]))).toBeNull();
    // Another entity is independent.
    expect(invariant.check(sim, report(71, [used(2, 'skill.heavy_blow')]))).toBeNull();
  });

  it('flags a skill used again before its cooldown', () => {
    const invariant = fresh();
    invariant.check(sim, report(10, [used(1, 'skill.heavy_blow')]));
    expect(invariant.check(sim, report(69, [used(1, 'skill.heavy_blow')]))).toContain(
      'used skill.heavy_blow 5900 ms after the last use (cooldown 6000 ms)',
    );
  });

  it('flags a start within the GCD of the previous start (instant or cast)', () => {
    const invariant = fresh();
    invariant.check(sim, report(10, [castStarted(1, 'skill.spark_rune')]));
    expect(invariant.check(sim, report(19, [used(1, 'skill.heavy_blow')]))).toBe(
      'cooldown broken: #1 started skill.heavy_blow 900 ms after its last start (gcd 1000 ms)',
    );
  });

  it('does not count a cast completion as a start', () => {
    const invariant = fresh();
    invariant.check(sim, report(10, [castStarted(1, 'skill.spark_rune')]));
    // completion at +1.5 s, then an instant skill 0.1 s later: 1.6 s after the start
    expect(invariant.check(sim, report(25, [used(1, 'skill.spark_rune')]))).toBeNull();
    expect(invariant.check(sim, report(26, [used(1, 'skill.heavy_blow')]))).toBeNull();
  });

  it('forgets destroyed entities and ignores unknown skills', () => {
    const invariant = fresh();
    invariant.check(sim, report(10, [used(1, 'skill.heavy_blow')]));
    const destroyed: EmittedEvent = { type: 'entity.destroyed', payload: { entity: 1 } };
    expect(invariant.check(sim, report(11, [destroyed]))).toBeNull();
    expect(invariant.check(sim, report(12, [used(1, 'skill.heavy_blow')]))).toBeNull();
    expect(
      invariant.check(sim, report(13, [used(1, 'skill.nowhere'), used(1, 'skill.nowhere')])),
    ).toBeNull();
  });
});

describe('effects_capped', () => {
  const effect = (i: number): ActiveEffect => ({
    skillId: `skill.e${i}`,
    index: 0,
    kind: 'buff',
    source: null,
    durationMs: 1000,
    modifiers: [{ stat: 'patk', factor: 1.1 }],
    root: false,
    perTick: 0,
    ticks: 0,
    intervalMs: 0,
    key: `skill.e${i}#0`,
    appliedAtMs: i,
    expiresAtMs: 1000 + i,
    nextTickMs: Number.POSITIVE_INFINITY,
    ticksLeft: 0,
  });

  it('flags more effects than balance.skills.max_effects_per_entity', () => {
    const { sim, invariant } = setup();
    const max = real.balance.skills.max_effects_per_entity;
    const ok = place(sim);
    sim.world.add(ok, ActiveEffects, { list: Array.from({ length: max }, (_, i) => effect(i)) });
    expect(invariant('effects_capped').check(sim, report(1))).toBeNull();
    const over = place(sim);
    sim.world.add(over, ActiveEffects, {
      list: Array.from({ length: max + 1 }, (_, i) => effect(i)),
    });
    expect(invariant('effects_capped').check(sim, report(1))).toBe(
      `more than ${max} effects: #${over} has ${max + 1} effects`,
    );
  });
});

describe('cast_not_moving', () => {
  const casting = (): Casting => ({
    skillId: 'skill.spark_rune',
    target: 1,
    startedMs: 0,
    endsMs: 1500,
    seq: 0,
    resumeAttack: null,
  });

  it('flags a caster with a MovePath or an active steering intent', () => {
    const { sim, invariant } = setup();
    const still = place(sim);
    sim.world.add(still, Casting, casting());
    expect(invariant('cast_not_moving').check(sim, report(1))).toBeNull();
    const walker = place(sim);
    sim.world.add(walker, Casting, casting());
    sim.world.add(walker, MovePath, { waypoints: [{ x: 5, z: 1 }], speed: 5, seq: 1 });
    const steerer = place(sim);
    sim.world.add(steerer, Casting, casting());
    sim.world.add(steerer, Steer, {
      seq: 1,
      angle: 0,
      active: true,
      heardAtMs: 0,
      steps: 0,
      moved: false,
      speed: 5,
      tick: -1,
    });
    expect(invariant('cast_not_moving').check(sim, report(1))).toBe(
      `moving while casting: #${walker} casting with a MovePath; #${steerer} casting while steering`,
    );
  });

  it('skill_approach_valid flags a walker without a living target, over time or attacking', () => {
    const { sim, invariant } = setup();
    const walker = place(sim);
    sim.world.add(walker, SkillApproach, {
      skillId: 'skill.heavy_blow',
      target: 999,
      seq: 1,
      untilMs: 50,
      repathAtMs: 0,
      goal: null,
      resumeAttack: null,
    });
    expect(invariant('skill_approach_valid').check(sim, report(1))).toBe(
      `walk to a skill: #${walker} is no living player; #${walker} has no living target #999; ` +
        `#${walker} is 50 ms over time`,
    );
  });

  it('is skipped when the skills/effects modules are not registered', () => {
    const sim = createTestSimulation({
      modules: GAME_MODULES.filter(
        // M6.2: `travel` depends on `rest` and `skills`; M6: `npc` and `shop` on `travel`.
        (m) =>
          ![
            ...['skills', 'effects', 'ai', 'rest', 'locomotion', 'events', 'travel'],
            ...['npc', 'shop', 'quests', 'chest'],
          ].includes(m.id),
      ),
      content: real,
    });
    const invariants = createSkillInvariants(real);
    for (const invariant of invariants)
      expect(invariant.check(sim, report(1)), invariant.id).toBeNull();
  });
});

describe('skills scenario helpers', () => {
  const stats = (overrides: Partial<SkillStats>): SkillStats => ({
    classes: { 'class.a': 1 },
    issued: 0,
    accepted: 0,
    rejected: {},
    uses: {},
    mobUses: {},
    casts: { started: 0, completed: 0, interrupted: {} },
    approaches: { started: 0, used: 0, cancelled: 0, refused: 0 },
    hits: 0,
    misses: 0,
    heals: 0,
    taunts: 0,
    effects: { applied: 0, refreshed: 0, ticks: 0, removed: {} },
    learned: 0,
    ...overrides,
  });

  it('skillClasses lists the classes with skills in id order', () => {
    expect(skillClasses(real)).toEqual(['class.rune_mage', 'class.warden']);
    expect(skillClasses(testContent())).toEqual([]);
  });

  it('refuses content without classes with skills', () => {
    expect(() => createSkillsScenario({ content: testContent(), seed: 1 })).toThrow(
      'no class has skills',
    );
  });

  it('evaluateSkills fails only when uses were issued but none accepted', () => {
    expect(evaluateSkills(stats({})).status).toBe('skipped');
    expect(evaluateSkills(stats({ issued: 3, accepted: 0 }))).toEqual({
      status: 'fail',
      accepted: 0,
      issued: 3,
    });
    expect(evaluateSkills(stats({ issued: 3, accepted: 1 })).status).toBe('ok');
  });

  it('formats one sorted line', () => {
    const line = formatSkillStats(
      stats({
        classes: { 'class.b': 1, 'class.a': 2 },
        issued: 5,
        accepted: 4,
        rejected: { out_of_range: 1 },
        uses: { 'skill.z': 1, 'skill.a': 3 },
        mobUses: { 'skill.web': 1 },
        casts: { started: 2, completed: 1, interrupted: { target_lost: 1 } },
        approaches: { started: 4, used: 2, cancelled: 1, refused: 1 },
        hits: 3,
        misses: 1,
        effects: { applied: 2, refreshed: 1, ticks: 4, removed: { expired: 2 } },
        learned: 1,
      }),
    );
    expect(line).toBe(
      'classes (class.a 2, class.b 1): uses 5 (accepted 4 (out_of_range 1)); executed 4 ' +
        '(skill.a 3, skill.z 1), by mobs 1 (skill.web 1); casts 2 (completed 1, interrupted 1 ' +
        '(target_lost 1)); walks 4 (used 2, cancelled 1, refused 1); hits 3 (misses 1), heals 0, taunts 0; effects applied 2 (refreshed 1), ' +
        'ticks 4, removed 2 (expired 2); learned 1',
    );
  });
});

describe('skills scenario on the real content', () => {
  const run = (seed: number, walkers: number, ticks: number) => {
    const scenario = createScenario('skills', { content: real, seed, walkers });
    const result = runSimulation({
      ticks,
      seed,
      tickMs: 100,
      content: real,
      modules: GAME_MODULES,
      invariants: [...DEFAULT_INVARIANTS, ...scenario.invariants],
      beforeTick: (sim, tick) => scenario.beforeTick(sim, tick),
      afterTick: (sim, r) => scenario.afterTick(sim, r),
    });
    return { result, summary: scenario.summary() };
  };

  it('fighters of both classes use their skills without breaking an invariant', () => {
    const { result, summary } = run(42, 8, 800);
    expect(result.violations).toEqual([]);
    expect(summary.scenario).toBe('skills');
    const skills = summary.skills as SkillStats;
    expect(skills.classes).toEqual({ 'class.rune_mage': 2, 'class.warden': 2 });
    expect(skills.accepted).toBeGreaterThan(0);
    expect(evaluateSkills(skills).status).toBe('ok');
    // Both classes' level-1 skills executed: the warden's instant strike and the mage's cast.
    expect(skills.uses['skill.heavy_blow']).toBeGreaterThan(0);
    expect(skills.uses['skill.spark_rune']).toBeGreaterThan(0);
    expect(skills.casts.completed).toBeGreaterThan(0);
    // M4.16: skills are used from afar too, the character walks into range.
    expect(skills.approaches.used).toBeGreaterThan(0);
    expect(skills.hits).toBeGreaterThan(0);
    expect(skills.effects.applied).toBeGreaterThan(0);
    // The scenario never interrupts its own casts by moving or attacking.
    expect(skills.casts.interrupted['moved'] ?? 0).toBe(0);
    expect(summary.combat?.fighters).toBe(4);
  }, 60_000);

  it('is deterministic per seed', () => {
    const a = run(7, 4, 300);
    const b = run(7, 4, 300);
    expect(a.result.digest).toBe(b.result.digest);
    expect(a.summary).toEqual(b.summary);
  }, 60_000);
});
