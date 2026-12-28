/**
 * Scenario tests for `gm.super` (M4.15, docs/milestones/M4.15.md §6.1): the staff test mode with the
 * real modules: speed source, endless health and mana, one-hit kills, and long walks in combat.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { composeSpeedMps, SPEED_FACTOR_LIMITS } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import type { Command, EmittedEvent, EntityId, SimEvents, Simulation } from '../../core';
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
  TEST_ROUTE_RULES,
  testEffect,
} from '../../testing';
import { aiModule } from '../ai';
import { lampsModule } from '../lamps';
import { branchesModule } from '../branches';
import { COMBAT_COMMANDS, combatModule, startAutoAttack } from '../combat';
import { effectsModule } from '../effects';
import { LOCOMOTION_COMMANDS, locomotionModule } from '../locomotion';
import {
  MOVEMENT_COMMANDS,
  movementModule,
  MovePath,
  setSpeedFactor,
  speedFactorOf,
  steerStateOf,
} from '../movement';
import { partyModule } from '../party';
import { findPlayerEntity, PRESENCE_COMMANDS, presenceModule } from '../presence';
import { progressionModule } from '../progression';
import { hazardsModule } from '../hazards';
import { marksModule } from '../marks';
import { SKILLS_COMMANDS, skillsModule } from '../skills';
import { spatialModule } from '../spatial';
import { Mob, SPAWN_COMMANDS, spawnModule } from '../spawn';
import {
  applyDamage,
  Dead,
  hasOneHit,
  Health,
  isEndless,
  lethalHit,
  Mana,
  setShield,
  spendMana,
  VITALS_COMMANDS,
  vitalsModule,
} from '../vitals';
import { GM_COMMANDS, GM_ERRORS, gmModule, SUPER_MODE_OFF, SuperMode, superModeOf } from './index';

const MODULES = [
  spatialModule,
  presenceModule,
  movementModule,
  vitalsModule,
  combatModule,
  spawnModule,
  effectsModule,
  progressionModule,
  partyModule, // D1: progression asks it
  branchesModule,
  skillsModule,
  hazardsModule,
  marksModule,
  lampsModule,
  aiModule,
  locomotionModule,
  gmModule,
];
const ZONE_ID = 'zone.test_gm';
const CHAR = 'char-gm';
const STRIKE = createTestSkill({
  id: 'skill.test_strike',
  mpCost: 30,
  cooldownS: 1,
  rangeM: 3,
  effects: [testEffect.damage(1, 0.1)],
});

function newSim(options: { miss?: number; seed?: number } = {}): Simulation {
  const template = createTestMob({
    id: 'mob.test_boar',
    stats: { hp: 5000, pdef: 50, mdef: 50, patk: 60 },
    ai: { type: 'passive', aggro_range: 0 },
  });
  const cls = createTestClass({
    id: 'class.test_fighter',
    zoneId: ZONE_ID,
    baseHp: 100,
    baseMp: 50,
    skills: [STRIKE.id],
  });
  const zone = {
    ...createTestZone({ id: ZONE_ID, spawn: { x: 10, z: 10 }, size: { width: 600, depth: 200 } }),
    spawns: [{ mob: template.id, count: 1, center: { x: 60, z: 60 }, radius: 0 }],
  };
  const base = createTestContent();
  const content: ContentBundle = createTestContent({
    zones: { [zone.id]: zone },
    classes: { [cls.id]: cls },
    mobs: { [template.id]: template },
    skills: { [STRIKE.id]: STRIKE },
    balance: {
      ...base.balance,
      movement: { ...base.balance.movement, route: TEST_ROUTE_RULES },
      combat: { ...TEST_COMBAT_RULES, miss_chance: options.miss ?? 0 },
    },
  });
  return createTestSimulation({ modules: MODULES, seed: options.seed ?? 42, content });
}

function start(sim: Simulation, at = { x: 60, z: 58 }): { mob: EntityId; player: EntityId } {
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: ZONE_ID } });
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId: CHAR,
      name: 'Správkyně',
      classId: 'class.test_fighter',
      zoneId: ZONE_ID,
      position: { ...at, heading: 0 },
    },
  });
  sim.step();
  return {
    mob: sim.world.query(Mob)[0] as EntityId,
    player: findPlayerEntity(sim.world, CHAR) as EntityId,
  };
}

const superCmd = (
  entity: EntityId,
  state: Partial<{ speedFactor: number; health: boolean; oneHit: boolean }> = {},
  actor: EntityId | null = null,
): Command => ({
  type: GM_COMMANDS.super,
  actor,
  payload: { ...SUPER_MODE_OFF, ...state, entity },
});

const attack = (actor: EntityId, entityId: EntityId): Command => ({
  type: COMBAT_COMMANDS.attack,
  actor,
  payload: { entityId, seq: 1 },
});

function run(sim: Simulation, ...commands: Command[]) {
  for (const command of commands) sim.enqueue(command);
  const report = sim.step();
  return { events: report.events, results: report.commands.map((c) => c.result) };
}

function ofType<K extends keyof SimEvents>(
  events: readonly EmittedEvent[],
  type: K,
): SimEvents[K][] {
  return events.flatMap((e) => (e.type === type ? [e.payload as SimEvents[K]] : []));
}

describe('gm.super: command', () => {
  it('stores the whole state, reports a change once and removes the component when all is off', () => {
    const sim = newSim();
    const { player } = start(sim);
    expect(superModeOf(sim.world, player)).toEqual(SUPER_MODE_OFF);
    const on = run(sim, superCmd(player, { speedFactor: 3, oneHit: true }));
    expect(on.results).toEqual([{ ok: true }]);
    expect(ofType(on.events, 'gm.super_changed')).toEqual([
      { entity: player, speedFactor: 3, health: false, oneHit: true },
    ]);
    expect(superModeOf(sim.world, player)).toEqual({ speedFactor: 3, health: false, oneHit: true });
    expect([hasOneHit(sim.world, player), isEndless(sim.world, player)]).toEqual([true, false]);
    expect(speedFactorOf(sim.world, player)).toBe(3);
    const same = run(sim, superCmd(player, { speedFactor: 3, oneHit: true }));
    expect(same.results).toEqual([{ ok: true }]);
    expect(ofType(same.events, 'gm.super_changed')).toEqual([]);
    const off = run(sim, superCmd(player));
    expect(ofType(off.events, 'gm.super_changed')).toHaveLength(1);
    expect(sim.world.has(player, SuperMode)).toBe(false);
    expect(hasOneHit(sim.world, player)).toBe(false);
    expect(speedFactorOf(sim.world, player)).toBe(1);
  });

  it('refuses an actor, a bad payload and anything but a player', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    expect(run(sim, superCmd(player, { health: true }, player)).results).toEqual([
      { ok: false, reason: GM_ERRORS.forbidden },
    ]);
    for (const payload of [
      null,
      { entity: player },
      { entity: player, speedFactor: 7, health: true, oneHit: true },
      { entity: player, speedFactor: 0, health: true, oneHit: true },
      { entity: player, speedFactor: 1, health: 'yes', oneHit: true },
      { entity: player, speedFactor: 1, health: true, oneHit: true, by: 'x' },
    ]) {
      expect(run(sim, { type: GM_COMMANDS.super, actor: null, payload }).results).toEqual([
        { ok: false, reason: GM_ERRORS.invalid_payload },
      ]);
    }
    for (const entity of [mob, 9999]) {
      expect(run(sim, superCmd(entity, { health: true })).results).toEqual([
        { ok: false, reason: GM_ERRORS.not_found },
      ]);
    }
  });
});

describe('gm.super: speed', () => {
  it('composes exactly like composeSpeedMps, for paths and for steering', () => {
    const sim = newSim();
    const { player } = start(sim, { x: 20, z: 20 });
    const ctx = contextOf(sim);
    const expected = composeSpeedMps(5, { effects: 0.85, gm: 3, locomotion: 1.4 });
    setSpeedFactor(ctx, player, 0.85, 'effects');
    run(
      sim,
      superCmd(player, { speedFactor: 3 }),
      { type: LOCOMOTION_COMMANDS.setRun, actor: player, payload: { run: true } },
      { type: MOVEMENT_COMMANDS.moveTo, actor: player, payload: { x: 90, z: 20, seq: 1 } },
    );
    expect(sim.world.require(player, MovePath).speed).toBe(expected);
    run(sim, {
      type: MOVEMENT_COMMANDS.steer,
      actor: player,
      payload: { angle: 16_384, seq: 2 },
    });
    expect(steerStateOf(sim.world, player)?.speed).toBe(expected);
    // The composed factor is capped.
    setSpeedFactor(ctx, player, 4, 'effects');
    expect(speedFactorOf(sim.world, player)).toBe(SPEED_FACTOR_LIMITS.max);
    expect(composeSpeedMps(5, { effects: 4, gm: 3, locomotion: 1.4 })).toBe(30);
  });

  it('re-times a running path', () => {
    const sim = newSim();
    const { player } = start(sim, { x: 20, z: 20 });
    run(sim, {
      type: MOVEMENT_COMMANDS.moveTo,
      actor: player,
      payload: { x: 90, z: 20, seq: 1 },
    });
    const { events } = run(sim, superCmd(player, { speedFactor: 3 }));
    expect(ofType(events, 'movement.retimed')).toEqual([
      expect.objectContaining({ entity: player, seq: 1, speed: 15 }),
    ]);
  });
});

describe('gm.super: endless health and mana', () => {
  it('fills HP and MP, keeps them under attack and still fights for real', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    applyDamage(contextOf(sim), player, 60, null);
    spendMana(contextOf(sim), player, 40);
    run(sim, superCmd(player, { health: true }));
    const full = sim.world.require(player, Health).maxHp;
    expect(sim.world.require(player, Health).hp).toBe(full);
    expect(sim.world.require(player, Mana).mp).toBe(sim.world.require(player, Mana).maxMp);
    const events = eventLog([...(sim.enqueue(attack(player, mob)), runTicks(sim, 100))]);
    const taken = ofType(events, 'vitals.damaged').filter((d) => d.entity === player);
    expect(taken.reduce((sum, d) => sum + d.amount, 0)).toBeGreaterThan(full);
    expect(taken.every((d) => d.hp === full && d.amount > 0)).toBe(true);
    // Swings on an endless character are never reported as killing.
    expect(ofType(events, 'combat.attack_resolved').some((a) => a.dst === player && a.killed)).toBe(
      false,
    );
    expect(sim.world.has(player, Dead)).toBe(false);
    // Off again: the next hits hurt and kill.
    run(sim, superCmd(player));
    runTicks(sim, 100);
    expect(sim.world.has(player, Dead)).toBe(true);
  });

  it('skills cost nothing', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    run(sim, superCmd(player, { health: true }));
    const mana = sim.world.require(player, Mana);
    for (let i = 0; i < 3; i++) {
      const { results } = run(sim, {
        type: SKILLS_COMMANDS.use,
        actor: player,
        payload: { skillId: STRIKE.id, targetId: mob },
      });
      expect(results).toEqual([{ ok: true }]);
      runTicks(sim, 12);
    }
    expect(sim.world.require(player, Mana)).toEqual(mana);
  });

  it('does not revive; after the respawn the mode still holds', () => {
    const sim = newSim();
    const { player } = start(sim);
    applyDamage(contextOf(sim), player, 100_000, null);
    expect(run(sim, superCmd(player, { health: true })).results).toEqual([{ ok: true }]);
    expect(sim.world.require(player, Health).hp).toBe(0);
    expect(sim.world.has(player, Dead)).toBe(true);
    run(sim, { type: VITALS_COMMANDS.respawn, actor: player, payload: {} });
    applyDamage(contextOf(sim), player, 100_000, null);
    expect(sim.world.has(player, Dead)).toBe(false);
  });
});

describe('gm.super: one-hit kills', () => {
  it('kills a mob with the first swing although every swing would miss', () => {
    const sim = newSim({ miss: 1 });
    const { player, mob } = start(sim);
    run(sim, superCmd(player, { oneHit: true }));
    const { events } = run(sim, attack(player, mob));
    expect(ofType(events, 'combat.attack_resolved')).toEqual([
      expect.objectContaining({ src: player, dst: mob, dmg: 5000, miss: false, killed: true }),
    ]);
    // XP, loot and event contribution follow the usual kill event.
    expect(ofType(events, 'spawn.mob_killed')).toEqual([
      expect.objectContaining({ entity: mob, killer: player }),
    ]);
  });

  it('kills with a skill too', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    run(sim, superCmd(player, { oneHit: true }));
    const { events } = run(sim, {
      type: SKILLS_COMMANDS.use,
      actor: player,
      payload: { skillId: STRIKE.id, targetId: mob },
    });
    expect(ofType(events, 'skills.hit')).toEqual([
      expect.objectContaining({ dst: mob, killed: true, miss: false }),
    ]);
    expect(sim.world.has(mob, Dead)).toBe(true);
  });

  it('never touches players and leaves other hits alone', () => {
    const sim = newSim();
    const { player, mob } = start(sim);
    run(sim, superCmd(player, { oneHit: true }));
    const ctx = contextOf(sim);
    const hit = { dmg: 7, crit: false, miss: false };
    expect(lethalHit(ctx, player, player, hit)).toEqual({ ...hit, killed: false, absorbed: 0 });
    expect(lethalHit(ctx, mob, player, hit)).toEqual({ ...hit, killed: false, absorbed: 0 });
    expect(lethalHit(ctx, mob, player, { ...hit, dmg: 0, miss: true }).miss).toBe(true);
    expect(lethalHit(ctx, player, mob, { ...hit, dmg: 9000 }).dmg).toBe(9000);
    // R2.1: a shield is no way to survive it.
    expect(setShield(ctx, mob, 500, 1000)).toBe(true);
    expect(lethalHit(ctx, player, mob, hit)).toMatchObject({ killed: true, absorbed: 500 });
    expect(lethalHit(ctx, player, 9999, hit)).toMatchObject({ dmg: 7 });
  });

  it('draws the same random numbers with the mode on and off', () => {
    const draws = (oneHit: boolean) => {
      const sim = newSim({ seed: 5 });
      const { player, mob } = start(sim);
      run(sim, superCmd(player, { oneHit }));
      run(sim, attack(player, mob));
      return sim.rng.next();
    };
    expect(draws(true)).toBe(draws(false));
  });
});

describe('long walks in combat (M4.15 §7, locomotion)', () => {
  it('a hit ends the route but not the step; a new click goes on', () => {
    const sim = newSim();
    const { player, mob } = start(sim, { x: 60, z: 50 });
    const far: Command = {
      type: MOVEMENT_COMMANDS.moveTo,
      actor: player,
      payload: { x: 560, z: 180, seq: 4 },
    };
    run(sim, far);
    expect(sim.world.get(player, MovePath)?.route).toBeDefined();
    applyDamage(contextOf(sim), player, 1, mob);
    const { events } = run(sim);
    expect(ofType(events, 'movement.route_ended')).toEqual([
      expect.objectContaining({ entity: player, seq: 4, reason: 'combat' }),
    ]);
    expect(sim.world.has(player, MovePath)).toBe(true);
    expect(sim.world.get(player, MovePath)?.route).toBeUndefined();
    expect(run(sim, far).results).toEqual([{ ok: true }]);
    expect(sim.world.get(player, MovePath)?.route).toBeDefined();
  });

  it('a missed swing ends the route of the attacked player too', () => {
    const sim = newSim({ miss: 1 });
    const { player, mob } = start(sim, { x: 60, z: 58 });
    expect(startAutoAttack(contextOf(sim), mob, player).ok).toBe(true);
    const first = run(sim, {
      type: MOVEMENT_COMMANDS.moveTo,
      actor: player,
      payload: { x: 560, z: 180, seq: 4 },
    });
    const events = [...first.events, ...eventLog(runTicks(sim, 5))];
    expect(ofType(events, 'combat.attack_resolved')[0]).toMatchObject({ dst: player, miss: true });
    expect(ofType(events, 'movement.route_ended')).toHaveLength(1);
    expect(sim.world.get(player, MovePath)?.route).toBeUndefined();
  });
});
