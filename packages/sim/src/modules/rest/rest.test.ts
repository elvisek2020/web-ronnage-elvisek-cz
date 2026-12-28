/**
 * Scenario tests for `rest` (docs/milestones/M4.8.md §5, ADR 0025) with the real modules spatial,
 * presence, movement, vitals, combat, locomotion and rest: "given seed 42, an open test zone, a
 * test fighter (1000 HP / 500 MP) and a hand-made mob, when sit / move_to / steer / attack / hits
 * happen, then these components, regeneration numbers and events follow". Never uses real game
 * content; time only through the simulation's ManualClock.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { Command, EmittedEvent, EntityId, Simulation, TickReport } from '../../core';
import {
  contextOf,
  createTestClass,
  createTestContent,
  createTestSimulation,
  createTestZone,
  eventLog,
  runTicks,
} from '../../testing';
import { branchesModule } from '../branches';
import {
  AutoAttack,
  COMBAT_COMMANDS,
  COMBAT_ERRORS,
  combatModule,
  startAutoAttack,
  Target,
} from '../combat';
import { effectsModule } from '../effects';
import { locomotionModule } from '../locomotion';
import {
  Immobile,
  MoveHold,
  MovePath,
  MOVEMENT_COMMANDS,
  MOVEMENT_ERRORS,
  movementModule,
  MoveSpeed,
  setImmobile,
  steerStateOf,
} from '../movement';
import { partyModule } from '../party';
import { findPlayerEntity, PRESENCE_COMMANDS, presenceModule } from '../presence';
import { progressionModule } from '../progression';
import { gmModule } from '../gm';
import { hazardsModule } from '../hazards';
import { marksModule } from '../marks';
import { skillsModule } from '../skills';
import { InZone, Position, spatialModule } from '../spatial';
import { spawnModule } from '../spawn';
import {
  applyDamage,
  CombatClock,
  CombatStats,
  Dead,
  Faction,
  Health,
  Mana,
  markInCombat,
  regenFactorOf,
  VITALS_COMMANDS,
  vitalsModule,
} from '../vitals';
import {
  isSitting,
  REST_COMMANDS,
  REST_ERRORS,
  REST_HOLD,
  restModule,
  restStateOf,
  Sitting,
} from './index';

const MODULES = [
  spatialModule,
  presenceModule,
  movementModule,
  vitalsModule,
  combatModule,
  // M7: rest and locomotion depend on skills (effects, spawn, progression).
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
const ZONE = createTestZone({
  id: 'zone.test_open',
  spawn: { x: 50, z: 50 },
  size: { width: 200, depth: 200 },
});
const CLASS = createTestClass({
  id: 'class.test_fighter',
  zoneId: ZONE.id,
  baseHp: 1000,
  baseMp: 500,
  combat: { patk: 20, pdef: 10, atk_speed: 1, attack_range: 2 },
});
const CHAR = 'char-rester';
/** 16-bit heading of +X (steering). */
const EAST = 16_384;

function content(): ContentBundle {
  return createTestContent({ zones: { [ZONE.id]: ZONE }, classes: { [CLASS.id]: CLASS } });
}

function newSim(): Simulation {
  return createTestSimulation({ modules: MODULES, seed: 42, content: content() });
}

/** Spawns the player through presence at (x, z) with the given saved vitals. */
function spawnPlayer(
  sim: Simulation,
  x = 20,
  z = 20,
  vitals: { hp: number; mp: number } | undefined = undefined,
): EntityId {
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId: CHAR,
      name: 'Poutník',
      classId: CLASS.id,
      zoneId: ZONE.id,
      position: { x, z, heading: 0 },
      ...(vitals ? { vitals } : {}),
    },
  });
  sim.step();
  const entity = findPlayerEntity(sim.world, CHAR);
  if (entity === undefined) throw new Error('player expected');
  return entity;
}

/** A mob entity built by hand (what `spawn` creates, without a Brain: it never acts alone). */
function placeMob(sim: Simulation, x: number, z: number, patk = 4): EntityId {
  const { world } = sim;
  const e = world.createEntity();
  world.add(e, Position, { x, z, heading: 0 });
  world.add(e, InZone, { zoneId: ZONE.id });
  world.add(e, Health, { hp: 5000, maxHp: 5000 });
  world.add(e, CombatStats, { patk, pdef: 5, atkSpeed: 1, attackRange: 1.5 });
  world.add(e, Faction, { id: 'monster' });
  world.add(e, CombatClock, { lastMs: Number.NEGATIVE_INFINITY });
  world.add(e, MoveSpeed, { mps: 3 });
  return e;
}

const sit = (actor: EntityId | null, payload: unknown = { sit: true }): Command => ({
  type: REST_COMMANDS.sit,
  actor,
  payload,
});
const moveTo = (actor: EntityId, x: number, z: number, seq = 1): Command => ({
  type: MOVEMENT_COMMANDS.moveTo,
  actor,
  payload: { x, z, seq },
});
const steer = (actor: EntityId, angle: number | null, seq: number): Command => ({
  type: MOVEMENT_COMMANDS.steer,
  actor,
  payload: { angle, seq },
});
const attack = (actor: EntityId, entityId: EntityId, seq = 1): Command => ({
  type: COMBAT_COMMANDS.attack,
  actor,
  payload: { entityId, seq },
});
const respawn = (actor: EntityId): Command => ({
  type: VITALS_COMMANDS.respawn,
  actor,
  payload: {},
});

function ofType<K extends EmittedEvent['type']>(events: EmittedEvent[], type: K) {
  return events.filter((e): e is Extract<EmittedEvent, { type: K }> => e.type === type);
}

const sitChanges = (reports: readonly TickReport[]) =>
  ofType(eventLog(reports), 'rest.sit_changed').map((e) => e.payload);

/** Sits the player down (one tick) and checks the command succeeded. */
function sitDown(sim: Simulation, player: EntityId): TickReport {
  sim.enqueue(sit(player));
  const report = sim.step();
  expect(report.commands.at(-1)?.result).toEqual({ ok: true });
  expect(isSitting(sim.world, player)).toBe(true);
  return report;
}

/** Ticks until the quiet window after the last hit has passed (`out_of_combat_s`). */
function waitOutOfCombat(sim: Simulation): void {
  runTicks(sim, (sim.content.balance.regen.out_of_combat_s * 1000) / sim.tickMs);
}

function vitalsOf(sim: Simulation, e: EntityId): { hp: number; mp: number } {
  return { hp: sim.world.require(e, Health).hp, mp: sim.world.require(e, Mana).mp };
}

describe('rest: regeneration ×sit_factor', () => {
  it('standing +20 HP / +10 MP per second, seated +60 / +30 (exact), standing again +20 / +10', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 20, 20, { hp: 100, mp: 10 });
    // The spawn tick already regenerates (CombatClock -Infinity): 2 HP and 1 MP per 100 ms.
    expect(vitalsOf(sim, p)).toEqual({ hp: 102, mp: 11 });

    runTicks(sim, 10);
    expect(vitalsOf(sim, p)).toEqual({ hp: 122, mp: 21 });

    // The sit command runs before this tick's regen, so all 10 ticks count ×3.
    sim.enqueue(sit(p));
    runTicks(sim, 10);
    expect(regenFactorOf(sim.world, p)).toBe(3);
    expect(vitalsOf(sim, p)).toEqual({ hp: 182, mp: 51 });

    sim.enqueue(sit(p, { sit: false }));
    runTicks(sim, 10);
    expect(regenFactorOf(sim.world, p)).toBe(1);
    expect(vitalsOf(sim, p)).toEqual({ hp: 202, mp: 61 });
  });

  it('uses balance.regen.sit_factor from content (×2 gives +40 / +20)', () => {
    const base = content();
    const sim = createTestSimulation({
      modules: MODULES,
      seed: 42,
      content: {
        ...base,
        balance: { ...base.balance, regen: { ...base.balance.regen, sit_factor: 2 } },
      },
    });
    const p = spawnPlayer(sim, 20, 20, { hp: 100, mp: 10 });
    sim.enqueue(sit(p));
    runTicks(sim, 10);
    expect(regenFactorOf(sim.world, p)).toBe(2);
    expect(vitalsOf(sim, p)).toEqual({ hp: 142, mp: 31 });
  });

  it('a seated character at full HP/MP stays seated and stays at the maximum', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    sitDown(sim, p);
    runTicks(sim, 20);
    expect(isSitting(sim.world, p)).toBe(true);
    expect(vitalsOf(sim, p)).toEqual({ hp: 1000, mp: 500 });
  });
});

describe('rest.sit: check order', () => {
  it('rejects no actor, unknown entities, bare entities and mobs as invalid_actor, then bad payloads', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const mob = placeMob(sim, 40, 40);
    const bare = sim.world.createEntity();
    sim.enqueue(sit(null));
    sim.enqueue(sit(9999));
    sim.enqueue(sit(bare));
    sim.enqueue(sit(mob));
    sim.enqueue(sit(mob, { sit: 'yes' }));
    sim.enqueue(sit(p, { sit: 'yes' }));
    sim.enqueue(sit(p, {}));
    sim.enqueue(sit(p, null));
    sim.enqueue(sit(p, { sit: true, extra: 1 }));
    const report = sim.step();
    expect(report.commands.map((c) => c.result)).toEqual([
      { ok: false, reason: REST_ERRORS.invalid_actor },
      { ok: false, reason: REST_ERRORS.invalid_actor },
      { ok: false, reason: REST_ERRORS.invalid_actor },
      { ok: false, reason: REST_ERRORS.invalid_actor },
      { ok: false, reason: REST_ERRORS.invalid_actor },
      { ok: false, reason: REST_ERRORS.invalid_payload },
      { ok: false, reason: REST_ERRORS.invalid_payload },
      { ok: false, reason: REST_ERRORS.invalid_payload },
      { ok: false, reason: REST_ERRORS.invalid_payload },
    ]);
    expect(sitChanges([report])).toEqual([]);
    expect(isSitting(sim.world, p)).toBe(false);
  });

  it('dead: refused (dead before in_combat); a bad payload is still invalid_payload; standing up is ok', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const mob = placeMob(sim, 22, 20);
    applyDamage(contextOf(sim), p, 99_999, mob); // dead and in combat
    sim.enqueue(sit(p, { sit: 1 }));
    sim.enqueue(sit(p));
    sim.enqueue(sit(p, { sit: false }));
    const report = sim.step();
    expect(report.commands.map((c) => c.result)).toEqual([
      { ok: false, reason: REST_ERRORS.invalid_payload },
      { ok: false, reason: REST_ERRORS.dead },
      { ok: true },
    ]);
    expect(sitChanges([report])).toEqual([]);
    expect(isSitting(sim.world, p)).toBe(false);
  });

  it('in_combat within out_of_combat_s of a hit or a miss, ok once the window has passed', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    applyDamage(contextOf(sim), p, 2, null);
    runTicks(sim, 10); // hit 1 s ago
    sim.enqueue(sit(p));
    expect(sim.step().commands[0]?.result).toEqual({ ok: false, reason: REST_ERRORS.in_combat });

    waitOutOfCombat(sim);
    markInCombat(contextOf(sim), p); // a miss counts too
    runTicks(sim, 10);
    sim.enqueue(sit(p));
    expect(sim.step().commands[0]?.result).toEqual({ ok: false, reason: REST_ERRORS.in_combat });

    // The last tick at which the window still holds is refused, the next one is accepted.
    runTicks(sim, (sim.content.balance.regen.out_of_combat_s * 1000) / sim.tickMs - 13);
    sim.enqueue(sit(p));
    expect(sim.step().commands[0]?.result).toEqual({ ok: false, reason: REST_ERRORS.in_combat });
    sim.enqueue(sit(p));
    const ok = sim.step();
    expect(ok.commands[0]?.result).toEqual({ ok: true });
    expect(sitChanges([ok])).toEqual([{ entity: p, sitting: true, reason: 'command' }]);
  });

  it('sits with Sitting {sinceMs: now}; sitting and standing again are idempotent without events', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    expect(restStateOf(sim.world, p)).toEqual({ sitting: false, sinceMs: null });
    sim.enqueue(sit(p, { sit: false })); // standing up while standing: ok, silent
    const idle = sim.step();
    expect(idle.commands[0]?.result).toEqual({ ok: true });
    expect(sitChanges([idle])).toEqual([]);

    sim.enqueue(sit(p));
    const nowMs = sim.clock.nowMs + sim.tickMs;
    const first = sim.step();
    expect(sitChanges([first])).toEqual([{ entity: p, sitting: true, reason: 'command' }]);
    expect(sim.world.get(p, Sitting)?.sinceMs).toBe(nowMs);
    expect(restStateOf(sim.world, p)).toEqual({ sitting: true, sinceMs: nowMs });

    sim.enqueue(sit(p));
    const again = sim.step();
    expect(again.commands[0]?.result).toEqual({ ok: true });
    expect(sitChanges([again])).toEqual([]);
    expect(sim.world.get(p, Sitting)?.sinceMs).toBe(nowMs);

    sim.enqueue(sit(p, { sit: false }));
    sim.enqueue(sit(p, { sit: false }));
    const stand = sim.step();
    expect(stand.commands.map((c) => c.result)).toEqual([{ ok: true }, { ok: true }]);
    expect(sitChanges([stand])).toEqual([{ entity: p, sitting: false, reason: 'command' }]);
    expect(restStateOf(sim.world, p)).toEqual({ sitting: false, sinceMs: null });
    expect(regenFactorOf(sim.world, p)).toBe(1);
  });

  it('restStateOf is null for mobs and unknown entities; isSitting false for them', () => {
    const sim = newSim();
    const mob = placeMob(sim, 40, 40);
    expect(restStateOf(sim.world, mob)).toBeNull();
    expect(restStateOf(sim.world, 9999)).toBeNull();
    expect(isSitting(sim.world, mob)).toBe(false);
    expect(isSitting(sim.world, 9999)).toBe(false);
  });
});

describe('rest.sit: sitting stops what the character was doing', () => {
  it('stops a walking path (movement.stopped halted) and stays seated', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    sim.enqueue(moveTo(p, 60, 20));
    sim.step();
    expect(sim.world.has(p, MovePath)).toBe(true);
    const report = sitDown(sim, p);
    const types = report.events.map((e) => e.type);
    expect(ofType(report.events, 'movement.stopped').map((e) => e.payload.reason)).toEqual([
      'halted',
    ]);
    expect(types.indexOf('movement.stopped')).toBeLessThan(types.indexOf('rest.sit_changed'));
    expect(sim.world.has(p, MovePath)).toBe(false);
    const x = sim.world.require(p, Position).x;
    runTicks(sim, 5);
    expect(sim.world.require(p, Position).x).toBe(x);
    expect(isSitting(sim.world, p)).toBe(true);
  });

  it('ends active steering (steer_ended superseded) and stays seated', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    sim.enqueue(steer(p, EAST, 1));
    sim.step();
    expect(steerStateOf(sim.world, p)?.active).toBe(true);
    const report = sitDown(sim, p);
    expect(ofType(report.events, 'movement.steer_ended').map((e) => e.payload.reason)).toEqual([
      'superseded',
    ]);
    expect(steerStateOf(sim.world, p)?.active).toBe(false);
    expect(sitChanges([report])).toEqual([{ entity: p, sitting: true, reason: 'command' }]);
  });

  it('ends an auto-attack with its approach path (auto_attack_stopped command) and stays seated', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const mob = placeMob(sim, 50, 20);
    sim.enqueue(attack(p, mob));
    sim.step();
    expect(sim.world.get(p, MovePath)?.by).toBe('combat');
    const report = sitDown(sim, p);
    expect(
      ofType(report.events, 'combat.auto_attack_stopped').map((e) => e.payload.reason),
    ).toEqual(['command']);
    expect(sim.world.has(p, MovePath)).toBe(false);
    expect(report.events.at(-1)?.type).toBe('rest.sit_changed');
    expect(sitChanges([report])).toEqual([{ entity: p, sitting: true, reason: 'command' }]);
  });
});

describe('rest: stand-up rules (same tick, exactly one rest.sit_changed)', () => {
  it('M4.9: own move_to while seated is refused (held) without side effects and keeps it seated', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    sitDown(sim, p);
    sim.enqueue(moveTo(p, 60, 20, 2));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: false, reason: MOVEMENT_ERRORS.held });
    expect(sitChanges([report])).toEqual([]);
    expect(ofType(report.events, 'movement.started')).toEqual([]);
    expect(sim.world.has(p, Sitting)).toBe(true);
    expect(sim.world.has(p, MovePath)).toBe(false);
    expect(sim.world.get(p, MoveHold)).toEqual({ by: [REST_HOLD] });
    expect(regenFactorOf(sim.world, p)).toBe(3);
    expect(sim.world.require(p, Position).x).toBe(20);
  });

  it('M4.9: sit false then move_to in the same tick stands up (command, never action) and walks', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    sitDown(sim, p);
    sim.enqueue(sit(p, { sit: false }));
    sim.enqueue(moveTo(p, 60, 20, 2));
    const report = sim.step();
    expect(report.commands.map((c) => c.result)).toEqual([{ ok: true }, { ok: true }]);
    expect(sitChanges([report])).toEqual([{ entity: p, sitting: false, reason: 'command' }]);
    expect(ofType(report.events, 'movement.started')).toHaveLength(1);
    expect(sim.world.has(p, MoveHold)).toBe(false);
    expect(regenFactorOf(sim.world, p)).toBe(1);
    expect(sim.world.require(p, Position).x).toBeGreaterThan(20);
  });

  it('a refused move_to (out of bounds, too far) keeps the character seated', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    sitDown(sim, p);
    sim.enqueue(moveTo(p, -50, 20, 2));
    sim.enqueue(moveTo(p, 190, 190, 3));
    const report = sim.step();
    expect(report.commands.map((c) => c.result.ok)).toEqual([false, false]);
    expect(sitChanges([report])).toEqual([]);
    expect(isSitting(sim.world, p)).toBe(true);
    expect(regenFactorOf(sim.world, p)).toBe(3);
  });

  it('M4.9: a new steering intent while seated is refused (held), its heartbeats never revive it', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    sim.enqueue(steer(p, EAST, 1));
    sim.step();
    sitDown(sim, p); // steering ended (superseded)
    const x = sim.world.require(p, Position).x;

    sim.enqueue(steer(p, EAST, 1)); // heartbeat of the ended intent
    const beat = sim.step();
    expect(beat.commands[0]?.result).toEqual({ ok: true });
    expect(sitChanges([beat])).toEqual([]);
    expect(isSitting(sim.world, p)).toBe(true);
    expect(sim.world.require(p, Position).x).toBe(x);

    sim.enqueue(steer(p, null, 2)); // a new intent without an angle: just "stand still"
    const still = sim.step();
    expect(still.commands[0]?.result).toEqual({ ok: true });
    expect(sitChanges([still])).toEqual([]);
    expect(isSitting(sim.world, p)).toBe(true);

    sim.enqueue(steer(p, EAST, 3)); // a new intent with an angle: refused
    const go = sim.step();
    expect(go.commands[0]?.result).toEqual({ ok: false, reason: MOVEMENT_ERRORS.held });
    expect(ofType(go.events, 'movement.steer_intent')).toEqual([]);
    expect(ofType(go.events, 'movement.steer_started')).toEqual([]);
    expect(sitChanges([go])).toEqual([]);
    expect(steerStateOf(sim.world, p)).toMatchObject({ seq: 3, active: false, ended: 'immobile' });

    // Heartbeats of the refused intent for >= 10 ticks: ok, nothing changes.
    const beats: TickReport[] = [];
    for (let i = 0; i < 12; i++) {
      sim.enqueue(steer(p, EAST, 3));
      beats.push(sim.step());
    }
    expect(beats.every((r) => r.commands[0]?.result.ok === true)).toBe(true);
    expect(sitChanges(beats)).toEqual([]);
    expect(ofType(eventLog(beats), 'movement.steer_intent')).toEqual([]);
    expect(isSitting(sim.world, p)).toBe(true);
    expect(steerStateOf(sim.world, p)?.active).toBe(false);
    expect(sim.world.require(p, Position).x).toBe(x);

    // Stand up first, then a NEW intent walks (the refused seq stays dead).
    sim.enqueue(sit(p, { sit: false }));
    sim.enqueue(steer(p, EAST, 3));
    sim.enqueue(steer(p, EAST, 4));
    const walk = sim.step();
    expect(walk.commands.map((c) => c.result)).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(sitChanges([walk])).toEqual([{ entity: p, sitting: false, reason: 'command' }]);
    expect(sim.world.require(p, Position).x).toBeGreaterThan(x);
  });

  it('M4.9: own attack on a mob out of reach while seated is refused (held), nothing changes', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const mob = placeMob(sim, 50, 20);
    sitDown(sim, p);
    sim.enqueue(attack(p, mob));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: false, reason: COMBAT_ERRORS.held });
    expect(ofType(report.events, 'combat.auto_attack_started')).toEqual([]);
    expect(ofType(report.events, 'movement.started')).toEqual([]);
    expect(sitChanges([report])).toEqual([]);
    expect(sim.world.has(p, AutoAttack)).toBe(false);
    expect(sim.world.has(p, Target)).toBe(false);
    expect(regenFactorOf(sim.world, p)).toBe(3);
  });

  it('M4.9: the seated reach check uses attackRange + range_tolerance_m (the swing reach)', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const tolerance = sim.content.balance.combat.range_tolerance_m;
    // attack_range 2 + tolerance: exactly at the edge is in reach, a hair beyond is not.
    const far = placeMob(sim, 20 + 2 + tolerance + 0.01, 20);
    const edge = placeMob(sim, 20, 20 + 2 + tolerance);
    sitDown(sim, p);
    sim.enqueue(attack(p, far));
    sim.enqueue(attack(p, edge));
    const report = sim.step();
    expect(report.commands.map((c) => c.result)).toEqual([
      { ok: false, reason: COMBAT_ERRORS.held },
      { ok: true },
    ]);
    expect(sitChanges([report])).toEqual([{ entity: p, sitting: false, reason: 'action' }]);
  });

  it('M4.9: a selection (combat.target) while seated is allowed and keeps it seated', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const mob = placeMob(sim, 50, 20);
    sitDown(sim, p);
    sim.enqueue({ type: COMBAT_COMMANDS.target, actor: p, payload: { entityId: mob } });
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(sim.world.get(p, Target)).toEqual({ entity: mob });
    expect(sitChanges([report])).toEqual([]);
    // The attack afterwards is still refused out of reach; the selection stays.
    sim.enqueue(attack(p, mob));
    expect(sim.step().commands[0]?.result).toEqual({ ok: false, reason: COMBAT_ERRORS.held });
    expect(sim.world.get(p, Target)).toEqual({ entity: mob });
    expect(isSitting(sim.world, p)).toBe(true);
  });

  it('own attack on a mob already in reach stands up (action)', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const mob = placeMob(sim, 21, 20);
    sitDown(sim, p);
    sim.enqueue(attack(p, mob));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(ofType(report.events, 'movement.started')).toHaveLength(0);
    expect(sitChanges([report])).toEqual([{ entity: p, sitting: false, reason: 'action' }]);
    // M4.9: the hold is gone and the swing happens in the same tick.
    expect(sim.world.has(p, MoveHold)).toBe(false);
    expect(ofType(report.events, 'combat.attack_resolved').map((e) => e.payload.src)).toEqual([p]);
  });

  it('a swing at the seated character stands it up (attacked) before the damage; then sitting is refused', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const mob = placeMob(sim, 21, 20);
    sitDown(sim, p);
    expect(startAutoAttack(contextOf(sim), mob, p).ok).toBe(true);
    const reports: TickReport[] = [];
    for (let i = 0; i < 30 && isSitting(sim.world, p); i++) reports.push(sim.step());
    const events = eventLog(reports);
    const resolved = ofType(events, 'combat.attack_resolved');
    expect(resolved.length).toBeGreaterThan(0);
    expect(resolved[0]?.payload).toMatchObject({ src: mob, dst: p });
    expect(sitChanges(reports)).toEqual([{ entity: p, sitting: false, reason: 'attacked' }]);
    const types = events.map((e) => e.type);
    expect(types.indexOf('combat.attack_resolved')).toBeLessThan(types.indexOf('rest.sit_changed'));
    expect(regenFactorOf(sim.world, p)).toBe(1);

    sim.enqueue(sit(p));
    expect(sim.step().commands[0]?.result).toEqual({ ok: false, reason: REST_ERRORS.in_combat });
  });

  it('a missed swing (attack_resolved with miss) also stands it up (attacked)', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const mob = placeMob(sim, 21, 20);
    sitDown(sim, p);
    sim.bus.emit('combat.attack_resolved', {
      src: mob,
      dst: p,
      dmg: 0,
      crit: false,
      miss: true,
      killed: false,
    });
    expect(isSitting(sim.world, p)).toBe(false);
    expect(regenFactorOf(sim.world, p)).toBe(1);
    expect(sitChanges([sim.step()])).toEqual([{ entity: p, sitting: false, reason: 'attacked' }]);
  });

  it('a swing BY another entity at someone else never stands the seated character up', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const mob = placeMob(sim, 21, 20);
    const other = placeMob(sim, 30, 30);
    sitDown(sim, p);
    sim.bus.emit('combat.attack_resolved', {
      src: other,
      dst: mob,
      dmg: 3,
      crit: false,
      miss: false,
      killed: false,
    });
    applyDamage(contextOf(sim), mob, 3, other);
    expect(isSitting(sim.world, p)).toBe(true);
    expect(sitChanges([sim.step()])).toEqual([]);
  });

  it('damage without a swing (vitals.damaged) stands it up (attacked)', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    sitDown(sim, p);
    applyDamage(contextOf(sim), p, 5, null);
    expect(isSitting(sim.world, p)).toBe(false);
    expect(regenFactorOf(sim.world, p)).toBe(1);
    expect(sitChanges([sim.step()])).toEqual([{ entity: p, sitting: false, reason: 'attacked' }]);
  });

  it('vitals.died alone (defensive) stands it up (died)', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    sitDown(sim, p);
    sim.bus.emit('vitals.died', { entity: p, killer: null, x: 20, z: 20 });
    expect(isSitting(sim.world, p)).toBe(false);
    expect(sitChanges([sim.step()])).toEqual([{ entity: p, sitting: false, reason: 'died' }]);
  });

  it('a killing blow stands it up once (attacked from the damage, no second event); respawn = standing, factor 1', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const mob = placeMob(sim, 21, 20);
    sitDown(sim, p);
    applyDamage(contextOf(sim), p, 99_999, mob);
    expect(sim.world.has(p, Dead)).toBe(true);
    expect(sim.world.has(p, Sitting)).toBe(false);
    const report = sim.step();
    expect(sitChanges([report])).toEqual([{ entity: p, sitting: false, reason: 'attacked' }]);
    expect(regenFactorOf(sim.world, p)).toBe(1);

    sim.enqueue(respawn(p));
    const back = sim.step();
    expect(back.commands[0]?.result).toEqual({ ok: true });
    expect(sitChanges([back])).toEqual([]);
    expect(restStateOf(sim.world, p)).toEqual({ sitting: false, sinceMs: null });
    expect(regenFactorOf(sim.world, p)).toBe(1);
  });

  it('a movement.stop keeps the character seated (not an own movement)', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    sitDown(sim, p);
    sim.enqueue({ type: MOVEMENT_COMMANDS.stop, actor: p, payload: {} });
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(sitChanges([report])).toEqual([]);
    expect(isSitting(sim.world, p)).toBe(true);
  });
});

describe('M4.9: stand up first (MoveHold by rest)', () => {
  it('sitting adds the rest hold, every stand-up lifts it', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    expect(sim.world.has(p, MoveHold)).toBe(false);
    sitDown(sim, p);
    expect(sim.world.get(p, MoveHold)).toEqual({ by: [REST_HOLD] });
    sim.enqueue(sit(p, { sit: false }));
    sim.step();
    expect(sim.world.has(p, MoveHold)).toBe(false);
  });

  it('damage stands it up (attacked), the hold is gone and the next move_to is accepted', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    sitDown(sim, p);
    applyDamage(contextOf(sim), p, 5, null);
    expect(sim.world.has(p, MoveHold)).toBe(false);
    sim.enqueue(moveTo(p, 60, 20, 2));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(sitChanges([report])).toEqual([{ entity: p, sitting: false, reason: 'attacked' }]);
    expect(sim.world.require(p, Position).x).toBeGreaterThan(20);
  });

  it('death while seated: no hold, Immobile by vitals; respawn walks again', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const mob = placeMob(sim, 21, 20);
    sitDown(sim, p);
    applyDamage(contextOf(sim), p, 99_999, mob);
    expect(sim.world.has(p, MoveHold)).toBe(false);
    expect(sim.world.get(p, Immobile)).toEqual({ by: 'vitals' });
    sim.enqueue(moveTo(p, 60, 20, 2));
    expect(sim.step().commands[0]?.result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.immobile,
    });
    sim.enqueue(respawn(p));
    sim.step();
    sim.enqueue(moveTo(p, 60, 50, 3));
    expect(sim.step().commands[0]?.result).toEqual({ ok: true });
  });

  it('a rooted character (Immobile by effects) that sits and stands stays rooted; the hold never lifts the root', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    setImmobile(sim.world, p, true, 'effects'); // what an `effects` root does
    sitDown(sim, p);
    expect(sim.world.get(p, MoveHold)).toEqual({ by: [REST_HOLD] });
    sim.enqueue(sit(p, { sit: false }));
    sim.step();
    expect(sim.world.has(p, MoveHold)).toBe(false);
    expect(sim.world.get(p, Immobile)).toEqual({ by: 'effects' });
    sim.enqueue(moveTo(p, 60, 20, 2));
    expect(sim.step().commands[0]?.result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.immobile,
    });
    // The root ending while seated keeps the hold.
    sitDown(sim, p);
    setImmobile(sim.world, p, false, 'effects');
    sim.enqueue(moveTo(p, 60, 20, 3));
    expect(sim.step().commands[0]?.result).toEqual({ ok: false, reason: MOVEMENT_ERRORS.held });
    expect(isSitting(sim.world, p)).toBe(true);
  });

  it('a seated character with a running walk never moves (sit stops the walk, the hold refuses new ones)', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    sim.enqueue(moveTo(p, 60, 20, 1));
    sim.step();
    sitDown(sim, p);
    const at = sim.world.require(p, Position);
    for (let i = 0; i < 5; i++) {
      sim.enqueue(moveTo(p, 60, 20 + i, 2 + i));
      sim.enqueue(steer(p, EAST, 10 + i));
      sim.step();
    }
    expect(sim.world.require(p, Position)).toEqual(at);
    expect(isSitting(sim.world, p)).toBe(true);
  });
});
