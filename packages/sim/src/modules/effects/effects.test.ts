/**
 * Scenarios for `effects` (docs/milestones/M7.md §6.2, §6.5) with the real modules spatial,
 * presence, movement, vitals, combat, effects, spawn, progression, skills, locomotion and rest (no
 * `ai`): buffs and debuffs on effective stats, expiry, refresh, capacity, dot/hot ticks, root,
 * composition with running and sitting, death. Never uses real game content.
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
import { COMBAT_COMMANDS, combatModule } from '../combat';
import { LOCOMOTION_COMMANDS, locomotionModule } from '../locomotion';
import {
  Immobile,
  MovePath,
  MOVEMENT_COMMANDS,
  MOVEMENT_ERRORS,
  movementModule,
  speedFactorOf,
  Steer,
} from '../movement';
import { partyModule } from '../party';
import { findPlayerEntity, Player, PRESENCE_COMMANDS, presenceModule } from '../presence';
import { effectiveStatSheetOf, progressionModule, statSheetOf } from '../progression';
import { REST_COMMANDS, restModule } from '../rest';
import { spatialModule } from '../spatial';
import { Mob, SPAWN_COMMANDS, spawnModule } from '../spawn';
import { gmModule } from '../gm';
import { hazardsModule } from '../hazards';
import { marksModule } from '../marks';
import { SKILLS_COMMANDS, skillsModule } from '../skills';
import {
  applyDamage,
  Dead,
  effectiveCombatStats,
  Health,
  isInCombat,
  regenFactorOf,
  StatModifiers,
  VITALS_COMMANDS,
  vitalsModule,
} from '../vitals';
import {
  ActiveEffects,
  applyEffect,
  clearEffects,
  effectFactorsOf,
  effectKey,
  effectsModule,
  effectsOf,
  isRooted,
  removeEffect,
  type EffectSpec,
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
const NEAR = { x: 60, z: 58 };
const CHAR = 'char-hero';

const HARDEN = createTestSkill({
  id: 'skill.test_harden',
  target: 'self',
  effects: [
    testEffect.buff(
      [
        { stat: 'pdef', factor: 1.5 },
        { stat: 'patk', factor: 1.2 },
      ],
      5,
    ),
  ],
});
const BLEED = createTestSkill({
  id: 'skill.test_bleed',
  rangeM: 2.5,
  effects: [testEffect.dot(7, 3, 1)],
});
const RENEW = createTestSkill({
  id: 'skill.test_renew',
  target: 'self',
  effects: [testEffect.hot(9, 4, 0.5)],
});
const SKILLS: Skill[] = [HARDEN, BLEED, RENEW];

function newSim(
  setup: { mobHp?: number; skills?: Partial<ContentBundle['balance']['skills']> } = {},
): Simulation {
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
    skills: SKILLS.map((s) => s.id),
  });
  const zone = {
    ...createTestZone({ id: ZONE_ID, spawn: { x: 10, z: 10 }, size: { width: 200, depth: 200 } }),
    spawns: [{ mob: template.id, count: 1, center: MOB_AT, radius: 0 }],
  };
  const base = createTestContent();
  return createTestSimulation({
    modules: MODULES,
    content: createTestContent({
      zones: { [zone.id]: zone },
      classes: { [cls.id]: cls },
      mobs: { [template.id]: template },
      skills: Object.fromEntries(SKILLS.map((s) => [s.id, s])),
      balance: {
        ...base.balance,
        combat: { ...TEST_COMBAT_RULES, miss_chance: 0, crit_chance: 0, damage_variance: 0 },
        skills: { ...TEST_SKILL_RULES, ...setup.skills },
      },
    }),
  });
}

function start(sim: Simulation, at = NEAR): { mob: EntityId; player: EntityId } {
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE_ID } });
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId: CHAR,
      name: 'Hrdina',
      classId: 'class.test_fighter',
      zoneId: ZONE_ID,
      position: { x: at.x, z: at.z, heading: 0 },
    },
  });
  sim.step();
  return {
    mob: sim.world.query(Mob)[0] as EntityId,
    player: findPlayerEntity(sim.world, CHAR) as EntityId,
  };
}

function step(sim: Simulation, command: Command): TickReport {
  sim.enqueue(command);
  return sim.step();
}

function ofType<K extends EmittedEvent['type']>(events: EmittedEvent[], type: K) {
  return events.filter((e): e is Extract<EmittedEvent, { type: K }> => e.type === type);
}

/** A buff/debuff spec for `applyEffect` (tests only). */
function spec(overrides: Partial<EffectSpec> & Pick<EffectSpec, 'skillId'>): EffectSpec {
  return {
    index: 0,
    kind: 'buff',
    source: null,
    durationMs: 3000,
    modifiers: [],
    root: false,
    perTick: 0,
    ticks: 0,
    intervalMs: 0,
    ...overrides,
  };
}

describe('effects: buffs on effective stats', () => {
  it('a buff changes effectiveCombatStats and expires exactly at duration_s', () => {
    const sim = newSim();
    const { player } = start(sim);
    const ctx = contextOf(sim);
    const report = step(sim, {
      type: SKILLS_COMMANDS.use,
      actor: player,
      payload: { skillId: HARDEN.id },
    });
    const appliedAt = report.nowMs;
    expect(ofType(report.events, 'effects.applied').map((e) => e.payload)).toEqual([
      {
        entity: player,
        source: player,
        skillId: HARDEN.id,
        key: effectKey(HARDEN.id, 0),
        kind: 'buff',
        expiresAtMs: appliedAt + 5000,
        refreshed: false,
      },
    ]);
    expect(effectiveCombatStats(ctx, player)).toMatchObject({ patk: 24, pdef: 15 });
    // The `stats` message projects the same rule (review fix architecture-3).
    const sheet = statSheetOf(sim.world, player);
    const effective = effectiveStatSheetOf(ctx, player);
    expect(effective?.stats).toMatchObject({
      patk: effectiveCombatStats(ctx, player)?.patk,
      pdef: effectiveCombatStats(ctx, player)?.pdef,
      maxHp: sheet?.stats.maxHp,
    });
    expect(effective?.attributes).toBe(sheet?.attributes);
    expect(sim.world.get(player, StatModifiers)).toEqual({
      patk: 1.2,
      pdef: 1.5,
      matk: 1,
      mdef: 1,
      atkSpeed: 1,
    });
    expect(effectFactorsOf(sim.world, player)).toMatchObject({ patk: 1.2, pdef: 1.5 });
    const before = runTicks(sim, 49);
    expect(ofType(eventLog(before), 'effects.removed')).toEqual([]);
    const last = sim.step();
    expect(last.nowMs).toBe(appliedAt + 5000);
    expect(ofType(last.events, 'effects.removed').map((e) => e.payload)).toEqual([
      {
        entity: player,
        skillId: HARDEN.id,
        key: effectKey(HARDEN.id, 0),
        kind: 'buff',
        reason: 'expired',
      },
    ]);
    expect(effectiveCombatStats(ctx, player)).toMatchObject({ patk: 20, pdef: 10 });
    expect(effectiveStatSheetOf(ctx, player)).toBe(statSheetOf(sim.world, player));
    expect(sim.world.has(player, StatModifiers)).toBe(false);
    expect(sim.world.has(player, ActiveEffects)).toBe(false);
  });

  it('buffs and debuffs change auto-attack damage (effective patk vs effective pdef)', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    const ctx = contextOf(sim);
    applyEffect(
      ctx,
      player,
      spec({ skillId: 'skill.a', modifiers: [{ stat: 'patk', factor: 2 }] }),
    );
    applyEffect(
      ctx,
      mob,
      spec({ skillId: 'skill.b', kind: 'debuff', modifiers: [{ stat: 'pdef', factor: 0.2 }] }),
    );
    const report = step(sim, {
      type: COMBAT_COMMANDS.attack,
      actor: player,
      payload: { entityId: mob },
    });
    // resolveAttack: 40 × 50 / (50 + 1) = 39.2 -> 39 (no variance, no crit).
    expect(ofType(report.events, 'combat.attack_resolved')[0]?.payload.dmg).toBe(39);
  });

  it('an attack speed buff shortens the swing interval', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    applyEffect(
      contextOf(sim),
      player,
      spec({
        skillId: 'skill.haste',
        durationMs: 10_000,
        modifiers: [{ stat: 'atk_speed', factor: 2 }],
      }),
    );
    step(sim, { type: COMBAT_COMMANDS.attack, actor: player, payload: { entityId: mob } });
    const swings = ofType(eventLog(runTicks(sim, 10)), 'combat.attack_resolved');
    // First swing in the attack tick, then every 500 ms instead of 1000 ms.
    expect(swings).toHaveLength(2);
  });
});

describe('effects: refresh and capacity', () => {
  it('re-applying the same key refreshes it (one instance, new expiry)', () => {
    const sim = newSim();
    const { player } = start(sim);
    const use = { type: SKILLS_COMMANDS.use, actor: player, payload: { skillId: HARDEN.id } };
    step(sim, use);
    runTicks(sim, 19);
    const again = step(sim, use);
    expect(ofType(again.events, 'effects.applied')[0]?.payload).toMatchObject({
      refreshed: true,
      expiresAtMs: again.nowMs + 5000,
    });
    expect(effectsOf(sim.world, player)).toHaveLength(1);
    expect(effectsOf(sim.world, player)[0]?.appliedAtMs).toBe(again.nowMs);
    // Still the same factors (no stacking).
    expect(effectFactorsOf(sim.world, player).pdef).toBe(1.5);
  });

  it('a new effect over max_effects_per_entity drops the oldest (capacity)', () => {
    const sim = newSim({ skills: { max_effects_per_entity: 2 } });
    const { player } = start(sim);
    const ctx = contextOf(sim);
    applyEffect(ctx, player, spec({ skillId: 'skill.a' }));
    sim.step();
    applyEffect(ctx, player, spec({ skillId: 'skill.b' }));
    sim.step();
    applyEffect(ctx, player, spec({ skillId: 'skill.c' }));
    const report = sim.step();
    expect(ofType(report.events, 'effects.removed').map((e) => e.payload)).toEqual([
      { entity: player, skillId: 'skill.a', key: 'skill.a#0', kind: 'buff', reason: 'capacity' },
    ]);
    expect(effectsOf(sim.world, player).map((e) => e.skillId)).toEqual(['skill.b', 'skill.c']);
  });

  it('different skills multiply; removeEffect and clearEffects re-apply the rest', () => {
    const sim = newSim();
    const { player } = start(sim);
    const ctx = contextOf(sim);
    applyEffect(
      ctx,
      player,
      spec({ skillId: 'skill.a', modifiers: [{ stat: 'patk', factor: 1.5 }] }),
    );
    applyEffect(
      ctx,
      player,
      spec({ skillId: 'skill.b', modifiers: [{ stat: 'patk', factor: 2 }] }),
    );
    expect(effectiveCombatStats(ctx, player)?.patk).toBe(60);
    expect(removeEffect(ctx, player, 'skill.a#0', 'cleared')).toBe(true);
    expect(removeEffect(ctx, player, 'skill.a#0', 'cleared')).toBe(false);
    expect(effectiveCombatStats(ctx, player)?.patk).toBe(40);
    expect(clearEffects(ctx, player, 'cleared')).toBe(1);
    expect(clearEffects(ctx, player, 'cleared')).toBe(0);
    expect(effectiveCombatStats(ctx, player)?.patk).toBe(20);
  });

  it('refuses dead or unknown bearers and non-positive durations', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    const ctx = contextOf(sim);
    expect(applyEffect(ctx, 9999, spec({ skillId: 'skill.a' }))).toBe(false);
    expect(applyEffect(ctx, player, spec({ skillId: 'skill.a', durationMs: 0 }))).toBe(false);
    expect(
      applyEffect(ctx, player, spec({ skillId: 'skill.a', kind: 'dot', ticks: 2, intervalMs: 0 })),
    ).toBe(false);
    applyDamage(ctx, mob, 100_000, player);
    expect(applyEffect(ctx, mob, spec({ skillId: 'skill.a' }))).toBe(false);
  });
});

describe('effects: damage and heal over time', () => {
  it('dot ticks every interval (snapshotted amount), then expires; the source gets kill credit', () => {
    const sim = newSim({ mobHp: 30 });
    const { player, mob } = start(sim);
    const used = step(sim, {
      type: SKILLS_COMMANDS.use,
      actor: player,
      payload: { skillId: BLEED.id, targetId: mob },
    });
    // 7 × 50 / 55 = 6.36 -> 6 per tick, 3 ticks, 1 s apart.
    expect(effectsOf(sim.world, mob)[0]).toMatchObject({ perTick: 6, ticksLeft: 3 });
    const reports = runTicks(sim, 30);
    const ticks = ofType(eventLog(reports), 'effects.ticked');
    expect(ticks.map((e) => [e.payload.amount, e.payload.killed])).toEqual([
      [6, false],
      [6, false],
      [6, false],
    ]);
    const tickTimes = reports
      .filter((r) => ofType(r.events, 'effects.ticked').length > 0)
      .map((r) => r.nowMs - used.nowMs);
    expect(tickTimes).toEqual([1000, 2000, 3000]);
    expect(sim.world.require(mob, Health).hp).toBe(30 - 18);
    expect(ofType(eventLog(reports), 'effects.removed')[0]?.payload.reason).toBe('expired');
    expect(effectsOf(sim.world, mob)).toEqual([]);

    const killer = newSim({ mobHp: 10 });
    const k = start(killer);
    step(killer, {
      type: SKILLS_COMMANDS.use,
      actor: k.player,
      payload: { skillId: BLEED.id, targetId: k.mob },
    });
    const log = eventLog(runTicks(killer, 30));
    expect(ofType(log, 'effects.ticked').map((e) => e.payload.killed)).toEqual([false, true]);
    expect(ofType(log, 'spawn.mob_killed')[0]?.payload).toMatchObject({ killer: k.player });
    expect(ofType(log, 'progression.xp_gained')[0]?.payload.entity).toBe(k.player);
    // Death cleared the remaining tick.
    expect(ofType(log, 'effects.removed').map((e) => e.payload.reason)).toEqual(['died']);
  });

  it('a dot engages nothing by itself here but marks both in combat', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    step(sim, {
      type: SKILLS_COMMANDS.use,
      actor: player,
      payload: { skillId: BLEED.id, targetId: mob },
    });
    // Sitting is refused in combat.
    const sit = step(sim, { type: REST_COMMANDS.sit, actor: player, payload: { sit: true } });
    expect(sit.commands[0]?.result).toEqual({ ok: false, reason: 'in_combat' });
  });

  it('a wound that players lay in turn ticks on as if one had laid it, never more often', () => {
    /** Ticks of 12 s when `count` players take turns, one of them every `everyMs`. */
    const ticksOf = (count: number, everyMs: number, isPlayer = true): number => {
      const sim = newSim();
      const { player, mob } = start(sim);
      const wound = { index: 0, kind: 'dot' as const, durationMs: 3000, ticks: 3, perTick: 1 };
      const sources = Array.from({ length: count }, () => (isPlayer ? player : mob));
      // Everybody but the first is only a name with the component that makes a player.
      for (let i = 1; i < count; i++) {
        sources[i] = sim.world.createEntity();
        if (isPlayer) sim.world.add(sources[i]!, Player, sim.world.require(player, Player));
      }
      let ticks = 0;
      sim.bus.on('effects.ticked', () => ticks++);
      for (let i = 0; i < 120; i++) {
        if ((i * 100) % everyMs === 0) {
          const source = sources[((i * 100) / everyMs) % count]!;
          const spec = { ...wound, source, skillId: BLEED.id, intervalMs: 1000 };
          applyEffect(contextOf(sim), mob, { ...spec, modifiers: [], root: false });
        }
        sim.step();
      }
      return ticks;
    };
    expect(ticksOf(1, 3000)).toBe(12);
    expect(ticksOf(2, 1500)).toBe(12);
    expect(ticksOf(4, 700)).toBe(12);
    // One's own refresh starts the interval anew as ever, and so does the poison of creatures.
    expect(ticksOf(1, 700)).toBe(0);
    expect(ticksOf(4, 700, false)).toBe(0);
  });

  it('the wound of a player ends with the player: who wakes in town is not in the fight', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    const ctx = contextOf(sim);
    const wound = spec({ skillId: BLEED.id, kind: 'dot', durationMs: 9000, ticks: 9 });
    applyEffect(ctx, mob, { ...wound, source: player, perTick: 1, intervalMs: 1000 });
    applyEffect(ctx, mob, spec({ skillId: HARDEN.id, source: player }));
    runTicks(sim, 15);
    applyDamage(ctx, player, 5000, mob);
    expect(effectsOf(sim.world, mob).map(({ skillId }) => skillId)).toEqual([HARDEN.id]);
    const hp = sim.world.require(mob, Health).hp;
    step(sim, { type: VITALS_COMMANDS.respawn, actor: player, payload: {} });
    expect(isInCombat(ctx, player)).toBe(false);
    runTicks(sim, 20);
    expect(sim.world.require(mob, Health).hp).toBe(hp);
  });

  it('hot heals per tick and emits effects.ticked only when HP was restored', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    applyDamage(contextOf(sim), player, 20, mob);
    step(sim, { type: SKILLS_COMMANDS.use, actor: player, payload: { skillId: RENEW.id } });
    const log = eventLog(runTicks(sim, 20));
    // 9 per 0.5 s, 20 HP missing: 9, 9, 2 (full), the fourth tick restores nothing.
    expect(ofType(log, 'effects.ticked').map((e) => [e.payload.kind, e.payload.amount])).toEqual([
      ['hot', 9],
      ['hot', 9],
      ['hot', 2],
    ]);
    expect(sim.world.require(player, Health).hp).toBe(1000);
    expect(effectsOf(sim.world, player)).toEqual([]);
  });
});

describe('effects: root', () => {
  it('stops a path, refuses move_to and steering with immobile, lifts at expiry', () => {
    const sim = newSim();
    const { player } = start(sim, { x: 30, z: 30 });
    const ctx = contextOf(sim);
    step(sim, { type: MOVEMENT_COMMANDS.moveTo, actor: player, payload: { x: 30, z: 50 } });
    expect(sim.world.has(player, MovePath)).toBe(true);
    applyEffect(
      ctx,
      player,
      spec({ skillId: 'skill.web', kind: 'debuff', root: true, durationMs: 1000 }),
    );
    expect(sim.world.has(player, MovePath)).toBe(false);
    expect(sim.world.get(player, Immobile)).toEqual({ by: 'effects' });
    expect(isRooted(sim.world, player)).toBe(true);
    const move = step(sim, {
      type: MOVEMENT_COMMANDS.moveTo,
      actor: player,
      payload: { x: 40, z: 30 },
    });
    expect(move.commands[0]?.result).toEqual({ ok: false, reason: MOVEMENT_ERRORS.immobile });
    const steer = step(sim, {
      type: MOVEMENT_COMMANDS.steer,
      actor: player,
      payload: { angle: 0, seq: 9 },
    });
    expect(steer.commands[0]?.result).toEqual({ ok: false, reason: MOVEMENT_ERRORS.immobile });
    runTicks(sim, 8);
    expect(sim.world.has(player, Immobile)).toBe(false);
    const free = step(sim, {
      type: MOVEMENT_COMMANDS.moveTo,
      actor: player,
      payload: { x: 40, z: 30 },
    });
    expect(free.commands[0]?.result).toEqual({ ok: true });
  });

  it('M4.15: tells a long walk that it ended (a web deals no damage)', () => {
    const sim = newSim();
    const { player } = start(sim, { x: 30, z: 30 });
    step(sim, {
      type: MOVEMENT_COMMANDS.moveTo,
      actor: player,
      payload: { x: 30, z: 50, seq: 7 },
    });
    const path = sim.world.require(player, MovePath);
    const route = { goal: { x: 30, z: 500 }, nodes: [0, 1], next: 1, remainingM: 450 };
    sim.world.add(player, MovePath, { ...path, route });
    const ended: unknown[] = [];
    sim.bus.on('movement.route_ended', (event) => ended.push(event));
    applyEffect(contextOf(sim), player, spec({ skillId: 'skill.web', kind: 'debuff', root: true }));
    expect(sim.world.has(player, MovePath)).toBe(false);
    expect(ended).toEqual([
      expect.objectContaining({ entity: player, seq: 7, reason: 'combat' }) as unknown,
    ]);
  });

  it('ends active steering with immobile', () => {
    const sim = newSim();
    const { player } = start(sim, { x: 30, z: 30 });
    step(sim, { type: MOVEMENT_COMMANDS.steer, actor: player, payload: { angle: 0, seq: 1 } });
    expect(sim.world.get(player, Steer)?.active).toBe(true);
    applyEffect(contextOf(sim), player, spec({ skillId: 'skill.web', kind: 'debuff', root: true }));
    const ended = ofType(sim.step().events, 'movement.steer_ended');
    expect(ended.map((e) => e.payload.reason)).toEqual(['immobile']);
  });

  it('a rooted attacker keeps its auto-attack and swings once the target comes into reach', () => {
    const sim = newSim();
    const { player, mob } = start(sim, { x: 60, z: 50 });
    applyEffect(
      contextOf(sim),
      player,
      spec({ skillId: 'skill.web', kind: 'debuff', root: true, durationMs: 2000 }),
    );
    step(sim, { type: COMBAT_COMMANDS.attack, actor: player, payload: { entityId: mob } });
    const log = eventLog(runTicks(sim, 5));
    expect(ofType(log, 'combat.auto_attack_stopped')).toEqual([]);
    expect(sim.world.has(player, MovePath)).toBe(false);
    // Root lifted: the chase starts.
    const later = eventLog(runTicks(sim, 30));
    expect(ofType(later, 'movement.started').length).toBeGreaterThan(0);
    expect(ofType(later, 'combat.attack_resolved').length).toBeGreaterThan(0);
  });

  it('never lifts a death Immobile; death clears every effect', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    const ctx = contextOf(sim);
    applyEffect(ctx, player, spec({ skillId: 'skill.web', kind: 'debuff', root: true }));
    applyEffect(
      ctx,
      player,
      spec({ skillId: 'skill.a', modifiers: [{ stat: 'pdef', factor: 2 }] }),
    );
    applyDamage(ctx, player, 100_000, mob);
    const report = sim.step();
    expect(ofType(report.events, 'effects.removed').map((e) => e.payload.reason)).toEqual([
      'died',
      'died',
    ]);
    expect(sim.world.has(player, Dead)).toBe(true);
    expect(sim.world.get(player, Immobile)).toEqual({ by: 'vitals' });
    expect(sim.world.has(player, ActiveEffects)).toBe(false);
    expect(sim.world.has(player, StatModifiers)).toBe(false);
    const respawned = step(sim, { type: VITALS_COMMANDS.respawn, actor: player, payload: {} });
    expect(respawned.commands[0]?.result).toEqual({ ok: true });
    expect(sim.world.has(player, Immobile)).toBe(false);
  });
});

describe('effects: composition with running and sitting (ADR 0031 §9)', () => {
  it('slow × run: the walking path is re-timed to base × run × slow', () => {
    const sim = newSim();
    const { player } = start(sim, { x: 30, z: 30 });
    step(sim, { type: LOCOMOTION_COMMANDS.setRun, actor: player, payload: { run: true } });
    step(sim, { type: MOVEMENT_COMMANDS.moveTo, actor: player, payload: { x: 30, z: 80 } });
    expect(sim.world.require(player, MovePath).speed).toBeCloseTo(5 * 1.4);
    applyEffect(
      contextOf(sim),
      player,
      spec({
        skillId: 'skill.frost',
        kind: 'debuff',
        modifiers: [{ stat: 'move_speed', factor: 0.5 }],
      }),
    );
    const retimed = ofType(sim.step().events, 'movement.retimed');
    expect(retimed.map((e) => e.payload.speed)).toEqual([5 * 1.4 * 0.5]);
    expect(speedFactorOf(sim.world, player)).toBeCloseTo(0.7);
    // Running ends: only the slow stays.
    step(sim, { type: LOCOMOTION_COMMANDS.setRun, actor: player, payload: { run: false } });
    expect(sim.world.require(player, MovePath).speed).toBeCloseTo(2.5);
    // Slow expires (3 s): walking speed again.
    runTicks(sim, 30);
    expect(speedFactorOf(sim.world, player)).toBe(1);
  });

  it('regen buff × sit: exact HP gain per tick', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    applyDamage(contextOf(sim), player, 500, mob);
    runTicks(sim, 80); // out of combat after 8 s
    step(sim, { type: REST_COMMANDS.sit, actor: player, payload: { sit: true } });
    expect(regenFactorOf(sim.world, player)).toBe(3);
    const before = sim.world.require(player, Health).hp;
    sim.step();
    // 1000 × 0.02 × 0.1 s × 3 = 6 per tick.
    expect(sim.world.require(player, Health).hp - before).toBe(6);
    applyEffect(
      contextOf(sim),
      player,
      spec({
        skillId: 'skill.calm',
        durationMs: 10_000,
        modifiers: [{ stat: 'regen', factor: 1.5 }],
      }),
    );
    expect(regenFactorOf(sim.world, player)).toBe(4.5);
    const mid = sim.world.require(player, Health).hp;
    sim.step();
    // × 1.5 = 9 per tick.
    expect(sim.world.require(player, Health).hp - mid).toBe(9);
    // Standing up keeps the buff part only.
    step(sim, { type: REST_COMMANDS.sit, actor: player, payload: { sit: false } });
    expect(regenFactorOf(sim.world, player)).toBe(1.5);
  });
});
