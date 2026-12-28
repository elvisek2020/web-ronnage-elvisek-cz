/**
 * Scenario tests for `locomotion` (docs/milestones/M4.5.md §6.3, ADR 0016) with the real modules
 * spatial, presence, movement, vitals, combat, spawn, ai and locomotion: "given seed 42, an open
 * test zone, a test fighter and a hand-made mob, when set_run / move_to / attack run, then these
 * speeds, lockouts and events follow". Never uses real game content.
 */
import type { Balance, ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type {
  Command,
  EmittedEvent,
  EntityId,
  SimProfiler,
  Simulation,
  TickReport,
} from '../../core';
import {
  contextOf,
  createTestClass,
  createTestContent,
  createTestSimulation,
  createTestZone,
  eventLog,
  runTicks,
  TEST_COMBAT_RULES,
} from '../../testing';
import { aiModule } from '../ai';
import { lampsModule } from '../lamps';
import { branchesModule } from '../branches';
import { COMBAT_COMMANDS, combatModule, startAutoAttack } from '../combat';
import {
  MovePath,
  MOVEMENT_COMMANDS,
  movementModule,
  MoveSpeed,
  PATH_SEARCH_SECTION,
  speedFactorOf,
} from '../movement';
import { partyModule } from '../party';
import { findPlayerEntity, PRESENCE_COMMANDS, presenceModule } from '../presence';
import { InZone, Position, spatialModule } from '../spatial';
import { effectsModule } from '../effects';
import { progressionModule } from '../progression';
import { gmModule } from '../gm';
import { hazardsModule } from '../hazards';
import { marksModule } from '../marks';
import { skillsModule } from '../skills';
import { spawnModule } from '../spawn';
import {
  CombatClock,
  CombatStats,
  Dead,
  Faction,
  Health,
  VITALS_COMMANDS,
  vitalsModule,
} from '../vitals';
import { LOCOMOTION_COMMANDS, LOCOMOTION_ERRORS, locomotionModule, Run, runStateOf } from './index';

const MODULES = [
  spatialModule,
  presenceModule,
  movementModule,
  vitalsModule,
  combatModule,
  spawnModule,
  // M7: ai and locomotion depend on skills (effects, progression).
  effectsModule,
  progressionModule,
  partyModule, // D1: progression asks it
  branchesModule,
  skillsModule,
  gmModule,
  hazardsModule,
  marksModule,
  lampsModule,
  aiModule,
  locomotionModule,
];
const ZONE = createTestZone({
  id: 'zone.test_open',
  spawn: { x: 20, z: 20 },
  size: { width: 200, depth: 200 },
});
const CLASS = createTestClass({
  id: 'class.test_fighter',
  zoneId: ZONE.id,
  baseHp: 200,
  combat: { patk: 20, pdef: 10, atk_speed: 1, attack_range: 2 },
});
const CHAR = 'char-runner';
const WALK = 5;
const RUN = 7;

interface Setup {
  movement?: Partial<Balance['movement']>;
  combat?: Partial<Balance['combat']>;
  profiler?: SimProfiler;
}

function content(setup: Setup): ContentBundle {
  const base = createTestContent();
  return createTestContent({
    zones: { [ZONE.id]: ZONE },
    classes: { [CLASS.id]: CLASS },
    balance: {
      ...base.balance,
      movement: { ...base.balance.movement, ...setup.movement },
      combat: { ...TEST_COMBAT_RULES, ...setup.combat },
    },
  });
}

function newSim(setup: Setup = {}): Simulation {
  return createTestSimulation({
    modules: MODULES,
    seed: 42,
    content: content(setup),
    ...(setup.profiler ? { profiler: setup.profiler } : {}),
  });
}

/** Spawns the player through presence at (x, z) and returns its entity. */
function spawnPlayer(sim: Simulation, x: number, z: number, characterId = CHAR): EntityId {
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId,
      name: 'Běžec',
      classId: CLASS.id,
      zoneId: ZONE.id,
      position: { x, z, heading: 0 },
    },
  });
  sim.step();
  const entity = findPlayerEntity(sim.world, characterId);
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

const setRun = (actor: EntityId | null, payload: unknown): Command => ({
  type: LOCOMOTION_COMMANDS.setRun,
  actor,
  payload,
});
const moveTo = (actor: EntityId, x: number, z: number, seq = 1): Command => ({
  type: MOVEMENT_COMMANDS.moveTo,
  actor,
  payload: { x, z, seq },
});
const attack = (actor: EntityId, entityId: EntityId, seq = 1): Command => ({
  type: COMBAT_COMMANDS.attack,
  actor,
  payload: { entityId, seq },
});

function ofType<K extends EmittedEvent['type']>(events: EmittedEvent[], type: K) {
  return events.filter((e): e is Extract<EmittedEvent, { type: K }> => e.type === type);
}

/** Steps until `predicate` holds (max `limit` ticks); returns the reports including that tick. */
function runUntil(sim: Simulation, predicate: () => boolean, limit: number): TickReport[] {
  const reports: TickReport[] = [];
  for (let i = 0; i < limit && !predicate(); i++) reports.push(sim.step());
  expect(predicate()).toBe(true);
  return reports;
}

const speedOf = (sim: Simulation, e: EntityId) => sim.world.get(e, MovePath)?.speed;
const stateOf = (sim: Simulation, e: EntityId) => runStateOf(sim.world, sim.clock.nowMs, e);
const runChanges = (reports: readonly TickReport[]) =>
  ofType(eventLog(reports), 'locomotion.run_changed').map((e) => e.payload);

describe('locomotion: run intent', () => {
  it('adds an idle Run on entry without an event; runStateOf is null for others', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 20, 20);
    const mob = placeMob(sim, 40, 40);
    expect(sim.world.get(player, Run)).toEqual({ intent: false, lockedUntilMs: 0, active: false });
    expect(stateOf(sim, player)).toEqual({ run: false, locked: false, active: false });
    expect(stateOf(sim, mob)).toBeNull();
    expect(stateOf(sim, 9999)).toBeNull();
  });

  it('set_run on: the next move_to walks at player_speed_mps x run_factor (7 m/s)', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 20, 20);
    sim.enqueue(setRun(player, { run: true }));
    sim.enqueue(moveTo(player, 60, 20));
    const report = sim.step();
    expect(report.commands.map((c) => c.result)).toEqual([{ ok: true }, { ok: true }]);
    expect(runChanges([report])).toEqual([
      { entity: player, run: true, locked: false, lockStarted: false },
    ]);
    expect(stateOf(sim, player)).toEqual({ run: true, locked: false, active: true });
    expect(speedFactorOf(sim.world, player)).toBe(1.4);
    expect(speedOf(sim, player)).toBeCloseTo(RUN, 12);
    expect(ofType(report.events, 'movement.started')[0]?.payload.speed).toBeCloseTo(RUN, 12);
    expect(sim.world.require(player, Position).x).toBeCloseTo(20.7, 9);

    // idempotent: the same value again is ok and silent
    sim.enqueue(setRun(player, { run: true }));
    const again = sim.step();
    expect(again.commands[0]?.result).toEqual({ ok: true });
    expect(runChanges([again])).toEqual([]);
    expect(ofType(again.events, 'movement.retimed')).toEqual([]);
  });

  it('toggling mid-path re-times the same path (same seq, no new A*) at 7 then 5 m/s', () => {
    const sections: string[] = [];
    const sim = newSim({
      profiler: {
        measure(section, fn) {
          sections.push(section);
          return fn();
        },
      },
    });
    const player = spawnPlayer(sim, 20, 20);
    sim.enqueue(moveTo(player, 70, 25, 4));
    sim.step();
    expect(speedOf(sim, player)).toBe(WALK);
    const searches = sections.filter((s) => s === PATH_SEARCH_SECTION).length;

    sim.enqueue(setRun(player, { run: true }));
    const on = sim.step();
    sim.enqueue(setRun(player, { run: false }));
    const off = sim.step();

    const retimed = ofType([...on.events, ...off.events], 'movement.retimed').map((e) => e.payload);
    expect(retimed.map((r) => [r.entity, r.seq])).toEqual([
      [player, 4],
      [player, 4],
    ]);
    expect(retimed[0]?.speed).toBeCloseTo(RUN, 12);
    expect(retimed[1]?.speed).toBe(WALK);
    expect(ofType([...on.events, ...off.events], 'movement.started')).toEqual([]);
    expect(sections.filter((s) => s === PATH_SEARCH_SECTION).length).toBe(searches);
    expect(runChanges([on, off])).toEqual([
      { entity: player, run: true, locked: false, lockStarted: false },
      { entity: player, run: false, locked: false, lockStarted: false },
    ]);
    expect(speedOf(sim, player)).toBe(WALK);
    expect(sim.world.get(player, MovePath)?.seq).toBe(4);
  });

  it('rejects set_run of a mob, an unknown entity or no actor (invalid_actor) and a bad payload', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 20, 20);
    const mob = placeMob(sim, 40, 40);
    sim.enqueue(setRun(mob, { run: true }));
    sim.enqueue(setRun(9999, { run: true }));
    sim.enqueue(setRun(null, { run: true }));
    sim.enqueue(setRun(player, { run: 'yes' }));
    sim.enqueue(setRun(player, {}));
    sim.enqueue(setRun(player, null));
    const report = sim.step();
    expect(report.commands.map((c) => c.result)).toEqual([
      { ok: false, reason: LOCOMOTION_ERRORS.invalid_actor },
      { ok: false, reason: LOCOMOTION_ERRORS.invalid_actor },
      { ok: false, reason: LOCOMOTION_ERRORS.invalid_actor },
      { ok: false, reason: LOCOMOTION_ERRORS.invalid_payload },
      { ok: false, reason: LOCOMOTION_ERRORS.invalid_payload },
      { ok: false, reason: LOCOMOTION_ERRORS.invalid_payload },
    ]);
    expect(runChanges([report])).toEqual([]);
    expect(stateOf(sim, player)).toEqual({ run: false, locked: false, active: false });
  });

  it('run_factor 1 never changes the speed (the intent is still stored and reported)', () => {
    const sim = newSim({ movement: { run_factor: 1 } });
    const player = spawnPlayer(sim, 20, 20);
    sim.enqueue(setRun(player, { run: true }));
    sim.enqueue(moveTo(player, 60, 20));
    const report = sim.step();
    expect(runChanges([report])).toEqual([
      { entity: player, run: true, locked: false, lockStarted: false },
    ]);
    expect(stateOf(sim, player)).toEqual({ run: true, locked: false, active: false });
    expect(speedOf(sim, player)).toBe(WALK);
    expect(speedFactorOf(sim.world, player)).toBe(1);
  });
});

describe('locomotion: combat lockout', () => {
  it('own swing locks within the swing tick, walking again; unlocks 4 s after the last swing', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 20, 20);
    const mob = placeMob(sim, 30, 20);
    sim.enqueue(setRun(player, { run: true }));
    sim.enqueue(attack(player, mob));
    const first = sim.step();
    // the approach runs (planned without an explicit speed)
    expect(ofType(first.events, 'movement.started')[0]?.payload.speed).toBeCloseTo(RUN, 12);

    let swingTick: TickReport | undefined;
    runUntil(
      sim,
      () => {
        const r = sim.step();
        if (ofType(r.events, 'combat.attack_resolved').some((e) => e.payload.src === player)) {
          swingTick = r;
        }
        return swingTick !== undefined;
      },
      60,
    );
    const swing = swingTick as TickReport;
    expect(runChanges([swing])).toEqual([
      { entity: player, run: true, locked: true, lockStarted: true },
    ]);
    expect(stateOf(sim, player)).toEqual({ run: true, locked: true, active: false });
    expect(sim.world.require(player, Run).lockedUntilMs).toBe(swing.nowMs + 4000);
    expect(speedFactorOf(sim.world, player)).toBe(1);

    // walk away (cancels the auto-attack): locked, so 5 m/s although the intent is on
    sim.enqueue(moveTo(player, 20, 80, 2));
    const away = sim.step();
    expect(ofType(away.events, 'movement.started')[0]?.payload.speed).toBe(WALK);
    expect(ofType(away.events, 'combat.attack_resolved')).toEqual([]);

    const until = swing.nowMs + 4000;
    const wait = runUntil(sim, () => sim.clock.nowMs >= until, 60);
    const unlockTick = wait.at(-1) as TickReport;
    expect(unlockTick.nowMs).toBe(until);
    expect(wait.slice(0, -1).flatMap((r) => runChanges([r]))).toEqual([]);
    expect(runChanges([unlockTick])).toEqual([
      { entity: player, run: true, locked: false, lockStarted: false },
    ]);
    const retimed = ofType(unlockTick.events, 'movement.retimed').map((e) => e.payload);
    expect(retimed).toHaveLength(1);
    expect(retimed[0]).toMatchObject({ entity: player, seq: 2 });
    expect(retimed[0]?.speed).toBeCloseTo(RUN, 12);
    expect(speedOf(sim, player)).toBeCloseTo(RUN, 12);
    expect(sim.world.require(player, Run)).toEqual({
      intent: true,
      lockedUntilMs: 0,
      active: true,
    });
  });

  it('being hit locks too and re-times a running path down to walking', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 20, 20);
    const mob = placeMob(sim, 21, 20);
    sim.enqueue(setRun(player, { run: true }));
    sim.enqueue(moveTo(player, 20, 90));
    sim.step();
    expect(speedOf(sim, player)).toBeCloseTo(RUN, 12);
    expect(startAutoAttack(contextOf(sim), mob, player).ok).toBe(true);
    let hit: TickReport | undefined;
    runUntil(
      sim,
      () => {
        const r = sim.step();
        if (ofType(r.events, 'combat.attack_resolved').some((e) => e.payload.dst === player)) {
          hit = r;
        }
        return hit !== undefined;
      },
      10,
    );
    const report = hit as TickReport;
    expect(runChanges([report])).toEqual([
      { entity: player, run: true, locked: true, lockStarted: true },
    ]);
    expect(ofType(report.events, 'movement.retimed').map((e) => e.payload.speed)).toEqual([WALK]);
    expect(speedOf(sim, player)).toBe(WALK);
    expect(stateOf(sim, player)?.locked).toBe(true);
  });

  it('a miss locks as well', () => {
    const sim = newSim({ combat: { miss_chance: 1 } });
    const player = spawnPlayer(sim, 20, 20);
    const mob = placeMob(sim, 21.5, 20);
    sim.enqueue(setRun(player, { run: true }));
    sim.enqueue(attack(player, mob));
    const reports = runUntil(sim, () => stateOf(sim, player)?.locked === true, 20);
    const swings = ofType(eventLog(reports), 'combat.attack_resolved');
    expect(swings).toHaveLength(1);
    expect(swings[0]?.payload).toMatchObject({ src: player, miss: true, dmg: 0 });
    expect(ofType(eventLog(reports), 'vitals.damaged')).toEqual([]);
  });

  it('damage from a source without a swing (vitals.damaged) locks entity and source', () => {
    const sim = newSim();
    const a = spawnPlayer(sim, 20, 20, 'char-a');
    const b = spawnPlayer(sim, 30, 20, 'char-b');
    sim.bus.emit('vitals.damaged', { entity: a, source: b, amount: 1, hp: 199, maxHp: 200 });
    expect(stateOf(sim, a)?.locked).toBe(true);
    expect(stateOf(sim, b)?.locked).toBe(true);
    // environmental damage (no source) locks only the victim
    const c = spawnPlayer(sim, 40, 20, 'char-c');
    sim.bus.emit('vitals.damaged', { entity: c, source: null, amount: 1, hp: 199, maxHp: 200 });
    expect(stateOf(sim, c)?.locked).toBe(true);
  });

  it('repeated swings extend the lockout from the last one', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 20, 20);
    const mob = placeMob(sim, 21.5, 20);
    sim.enqueue(attack(player, mob));
    const reports = runTicks(sim, 35);
    const swingMs = reports
      .filter((r) =>
        ofType(r.events, 'combat.attack_resolved').some((e) => e.payload.src === player),
      )
      .map((r) => r.nowMs);
    expect(swingMs.length).toBeGreaterThan(2);
    expect(sim.world.require(player, Run).lockedUntilMs).toBe((swingMs.at(-1) as number) + 4000);
    // the intent is off: the lock is still reported (once), later swings only extend it
    expect(runChanges(reports)).toEqual([
      { entity: player, run: false, locked: true, lockStarted: true },
    ]);
  });

  it('lockout 0 never locks', () => {
    const sim = newSim({ movement: { run_combat_lockout_s: 0 } });
    const player = spawnPlayer(sim, 20, 20);
    const mob = placeMob(sim, 21.5, 20);
    sim.enqueue(setRun(player, { run: true }));
    sim.enqueue(attack(player, mob));
    const reports = runTicks(sim, 25);
    expect(ofType(eventLog(reports), 'combat.attack_resolved').length).toBeGreaterThan(0);
    expect(runChanges(reports)).toEqual([
      { entity: player, run: true, locked: false, lockStarted: false },
    ]);
    expect(stateOf(sim, player)).toEqual({ run: true, locked: false, active: true });
    expect(speedFactorOf(sim.world, player)).toBe(1.4);
  });

  it('respawn clears the lockout; set_run is allowed while dead', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 20, 20);
    const mob = placeMob(sim, 21, 20, 5000);
    expect(startAutoAttack(contextOf(sim), mob, player).ok).toBe(true);
    runUntil(sim, () => sim.world.has(player, Dead), 20);
    expect(stateOf(sim, player)?.locked).toBe(true);

    sim.enqueue(setRun(player, { run: true }));
    const dead = sim.step();
    expect(dead.commands[0]?.result).toEqual({ ok: true });
    expect(runChanges([dead])).toEqual([
      { entity: player, run: true, locked: true, lockStarted: false },
    ]);

    sim.enqueue({ type: VITALS_COMMANDS.respawn, actor: player, payload: {} });
    const respawn = sim.step();
    expect(respawn.commands[0]?.result).toEqual({ ok: true });
    expect(runChanges([respawn])).toEqual([
      { entity: player, run: true, locked: false, lockStarted: false },
    ]);
    expect(stateOf(sim, player)).toEqual({ run: true, locked: false, active: true });
    sim.enqueue(moveTo(player, 60, 60, 9));
    sim.step();
    expect(speedOf(sim, player)).toBeCloseTo(RUN, 12);
  });
});

describe('locomotion + combat: re-timing an approach', () => {
  it('switching to running during a combat approach re-times it and never cancels the attack', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 20, 20);
    const mob = placeMob(sim, 40, 20);
    sim.enqueue(attack(player, mob, 3));
    const first = sim.step();
    expect(ofType(first.events, 'combat.auto_attack_started')).toHaveLength(1);
    expect(sim.world.get(player, MovePath)).toMatchObject({ by: 'combat', speed: WALK });

    sim.enqueue(setRun(player, { run: true }));
    const on = sim.step();
    const retimed = ofType(on.events, 'movement.retimed').map((e) => e.payload);
    expect(retimed).toHaveLength(1);
    expect(retimed[0]?.speed).toBeCloseTo(RUN, 12);
    expect(sim.world.get(player, MovePath)?.by).toBe('combat');

    const rest = runUntil(sim, () => stateOf(sim, player)?.locked === true, 60);
    const log = eventLog([on, ...rest]);
    expect(ofType(log, 'combat.auto_attack_stopped')).toEqual([]);
    expect(
      ofType(log, 'combat.attack_resolved').filter((e) => e.payload.src === player),
    ).toHaveLength(1);
  });
});

describe('locomotion: keyboard steering (M4.6, ADR 0022)', () => {
  const steer = (actor: EntityId, angle: number | null, seq: number): Command => ({
    type: MOVEMENT_COMMANDS.steer,
    actor,
    payload: { angle, seq },
  });
  const units = (m: number) => Math.round(m * 1024);

  it('set_run then steer: 717-unit steps (7 m/s); the run toggle applies from the next step', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 20, 20);
    sim.enqueue(setRun(player, { run: true }));
    sim.enqueue(steer(player, 16_384, 1));
    const first = sim.step();
    expect(first.commands.map((c) => c.result)).toEqual([{ ok: true }, { ok: true }]);
    expect(units(sim.world.require(player, Position).x) - units(20)).toBe(717);
    sim.enqueue(steer(player, 16_384, 1));
    let before = units(sim.world.require(player, Position).x);
    sim.step();
    expect(units(sim.world.require(player, Position).x) - before).toBe(717);
    // no movement.retimed for steering: the factor is read every step
    sim.enqueue(setRun(player, { run: false }));
    sim.enqueue(steer(player, 16_384, 1));
    before = units(sim.world.require(player, Position).x);
    const walk = sim.step();
    expect(ofType(walk.events, 'movement.retimed')).toEqual([]);
    expect(units(sim.world.require(player, Position).x) - before).toBe(512);
  });

  it('the combat lockout drops a steering runner to 512-unit steps until it unlocks', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 20, 20);
    const mob = placeMob(sim, 21, 20);
    sim.enqueue(setRun(player, { run: true }));
    sim.enqueue(steer(player, 0, 1));
    sim.step();
    expect(startAutoAttack(contextOf(sim), mob, player).ok).toBe(true);
    // the mob (3 m/s) swings once in reach, which locks the runner
    runUntil(
      sim,
      () => {
        sim.enqueue(steer(player, 0, 1));
        sim.step();
        return stateOf(sim, player)?.locked === true;
      },
      5,
    );
    const steps: number[] = [];
    for (let i = 0; i < 5; i++) {
      const before = units(sim.world.require(player, Position).z);
      sim.enqueue(steer(player, 0, 1));
      sim.step();
      steps.push(units(sim.world.require(player, Position).z) - before);
    }
    expect(steps).toEqual([512, 512, 512, 512, 512]);
    expect(stateOf(sim, player)).toMatchObject({ run: true, locked: true });
    // out of the slow mob's reach the lockout runs out (4 s) and the steps grow back to 717
    for (let i = 0; i < 40 && stateOf(sim, player)?.locked === true; i++) {
      sim.enqueue(steer(player, 0, 1));
      sim.step();
    }
    expect(stateOf(sim, player)?.locked).toBe(false);
    const before = units(sim.world.require(player, Position).z);
    sim.enqueue(steer(player, 0, 1));
    sim.step();
    expect(units(sim.world.require(player, Position).z) - before).toBe(717);
  });
});
