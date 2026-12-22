/**
 * M4.9 (ADR 0025 addendum "nejdřív vstát", docs/milestones/M4.9.md §4.1): the `MoveHold` set of
 * `movement`. "Given seed 42 and an open test zone, when a module holds an entity in place, then
 * `move_to` / `planMove` and new steering intents are refused with `held` without side effects,
 * heartbeats never revive a refused intent and a hold never lifts `Immobile` (or the reverse)."
 * Never the real game content; time only through the simulation's ManualClock.
 */
import { describe, expect, it } from 'vitest';
import type { Command, EntityId, Simulation, TickReport } from '../../core';
import {
  contextOf,
  createTestContent,
  createTestSimulation,
  createTestZone,
  eventLog,
} from '../../testing';
import { InZone, Position, spatialModule } from '../spatial';
import { SearchCredit } from './components';
import {
  Immobile,
  isMoveHeld,
  MoveHold,
  MOVEMENT_COMMANDS,
  MOVEMENT_ERRORS,
  MovePath,
  movementModule,
  planMove,
  setImmobile,
  setMoveHold,
  Steer,
  steerStateOf,
} from './index';

const OPEN = createTestZone({
  id: 'zone.test_open',
  spawn: { x: 50, z: 50 },
  size: { width: 200, depth: 200 },
});
/** 16-bit heading of +X (steering). */
const EAST = 16_384;

const newSim = (): Simulation =>
  createTestSimulation({
    modules: [spatialModule, movementModule],
    seed: 42,
    content: createTestContent({ zones: { [OPEN.id]: OPEN } }),
  });

function place(sim: Simulation, x = 20, z = 20): EntityId {
  const entity = sim.world.createEntity();
  sim.world.add(entity, Position, { x, z, heading: 0 });
  sim.world.add(entity, InZone, { zoneId: OPEN.id });
  return entity;
}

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

/** Movement event types of the reports (`entity.created` of `place` is not interesting here). */
const types = (reports: readonly TickReport[]) =>
  eventLog(reports)
    .map((e) => e.type)
    .filter((type) => type.startsWith('movement.'));

describe('setMoveHold / isMoveHeld: a set of holders', () => {
  it('adds holders sorted and idempotently; the component exists exactly while the set is non-empty', () => {
    const sim = newSim();
    const e = place(sim);
    expect(isMoveHeld(sim.world, e)).toBe(false);
    setMoveHold(sim.world, e, 'rest', true);
    setMoveHold(sim.world, e, 'rest', true);
    expect(sim.world.get(e, MoveHold)).toEqual({ by: ['rest'] });
    setMoveHold(sim.world, e, 'emote', true);
    expect(sim.world.get(e, MoveHold)).toEqual({ by: ['emote', 'rest'] });
    // Removing one holder keeps the others (two modules never lift each other's hold).
    setMoveHold(sim.world, e, 'rest', false);
    expect(sim.world.get(e, MoveHold)).toEqual({ by: ['emote'] });
    expect(isMoveHeld(sim.world, e)).toBe(true);
    setMoveHold(sim.world, e, 'rest', false); // not a holder any more: no-op
    expect(sim.world.get(e, MoveHold)).toEqual({ by: ['emote'] });
    setMoveHold(sim.world, e, 'emote', false);
    expect(sim.world.has(e, MoveHold)).toBe(false);
    expect(isMoveHeld(sim.world, e)).toBe(false);
  });

  it('is a no-op for unknown entities; isMoveHeld false for them', () => {
    const sim = newSim();
    setMoveHold(sim.world, 9999, 'rest', true);
    expect(isMoveHeld(sim.world, 9999)).toBe(false);
  });

  it('emits no events and does not stop a running path by itself', () => {
    const sim = newSim();
    const e = place(sim);
    sim.enqueue(moveTo(e, 60, 20));
    sim.step();
    expect(sim.world.has(e, MovePath)).toBe(true);
    setMoveHold(sim.world, e, 'rest', true);
    const report = sim.step();
    expect(types([report])).not.toContain('movement.stopped');
    expect(sim.world.has(e, MovePath)).toBe(true);
  });
});

describe('planMove / movement.move_to: step 2c held', () => {
  it('refuses with held before any search: no path, no credit spent, no events', () => {
    const sim = newSim();
    const e = place(sim);
    setMoveHold(sim.world, e, 'rest', true);
    const credit = sim.world.get(e, SearchCredit);
    sim.enqueue(moveTo(e, 60, 20, 7));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: false, reason: MOVEMENT_ERRORS.held });
    expect(types([report])).toEqual([]);
    expect(sim.world.has(e, MovePath)).toBe(false);
    expect(sim.world.get(e, SearchCredit)).toEqual(credit);
    expect(sim.world.require(e, Position)).toEqual({ x: 20, z: 20, heading: 0 });
    // Also the trivial "already there" move and an approach plan (combat/loot use planMove).
    expect(planMove(contextOf(sim), e, { x: 20, z: 20 })).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.held,
    });
    expect(planMove(contextOf(sim), e, { x: 30, z: 20 }, { by: 'combat', seq: 2 })).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.held,
    });
  });

  it('checks after the payload and after immobile (step order 2 → 2b → 2c → 3)', () => {
    const sim = newSim();
    const e = place(sim);
    setMoveHold(sim.world, e, 'rest', true);
    sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: e, payload: { x: 'a', z: 1 } });
    sim.enqueue(moveTo(e, -50, 20)); // out of bounds, but held is checked first
    const first = sim.step();
    expect(first.commands.map((c) => c.result)).toEqual([
      { ok: false, reason: MOVEMENT_ERRORS.invalid_payload },
      { ok: false, reason: MOVEMENT_ERRORS.held },
    ]);
    setImmobile(sim.world, e, true, 'effects');
    sim.enqueue(moveTo(e, 60, 20));
    expect(sim.step().commands[0]?.result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.immobile,
    });
  });

  it('accepts again once the last holder is gone', () => {
    const sim = newSim();
    const e = place(sim);
    setMoveHold(sim.world, e, 'rest', true);
    setMoveHold(sim.world, e, 'rest', false);
    sim.enqueue(moveTo(e, 60, 20));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(types([report])).toContain('movement.started');
  });

  it('a stop while held stays ok (idempotent, no movement)', () => {
    const sim = newSim();
    const e = place(sim);
    setMoveHold(sim.world, e, 'rest', true);
    sim.enqueue({ type: MOVEMENT_COMMANDS.stop, actor: e, payload: {} });
    expect(sim.step().commands[0]?.result).toEqual({ ok: true });
  });
});

describe('movement.steer: step 5b held', () => {
  it('a new intent with an angle is refused, stored as ended (immobile), heartbeats never revive it', () => {
    const sim = newSim();
    const e = place(sim);
    setMoveHold(sim.world, e, 'rest', true);
    sim.enqueue(steer(e, EAST, 5));
    const refused = sim.step();
    expect(refused.commands[0]?.result).toEqual({ ok: false, reason: MOVEMENT_ERRORS.held });
    expect(types([refused])).toEqual([]); // no steer_intent, steer_started or steer_ended
    expect(steerStateOf(sim.world, e)).toMatchObject({ seq: 5, active: false, ended: 'immobile' });

    const beats: TickReport[] = [];
    for (let i = 0; i < 12; i++) {
      sim.enqueue(steer(e, EAST, 5));
      beats.push(sim.step());
    }
    expect(beats.map((r) => r.commands[0]?.result)).toEqual(Array(12).fill({ ok: true }));
    expect(types(beats)).toEqual([]);
    expect(steerStateOf(sim.world, e)?.active).toBe(false);
    expect(sim.world.require(e, Position)).toEqual({ x: 20, z: 20, heading: 0 });

    // Lifting the hold does not revive the refused seq either; a new seq steers.
    setMoveHold(sim.world, e, 'rest', false);
    sim.enqueue(steer(e, EAST, 5));
    sim.step();
    expect(sim.world.require(e, Position).x).toBe(20);
    sim.enqueue(steer(e, EAST, 6));
    const go = sim.step();
    expect(types([go])).toEqual(['movement.steer_started', 'movement.steer_intent']);
    expect(sim.world.require(e, Position).x).toBeGreaterThan(20);
  });

  it('a release (angle null) while held stays ok', () => {
    const sim = newSim();
    const e = place(sim);
    setMoveHold(sim.world, e, 'rest', true);
    sim.enqueue(steer(e, null, 1));
    expect(sim.step().commands[0]?.result).toEqual({ ok: true });
    expect(steerStateOf(sim.world, e)).toMatchObject({ seq: 1, active: false, ended: 'released' });
  });

  it('a refused new intent ends an active old intent with immobile', () => {
    const sim = newSim();
    const e = place(sim);
    sim.enqueue(steer(e, EAST, 1));
    sim.step();
    expect(steerStateOf(sim.world, e)?.active).toBe(true);
    setMoveHold(sim.world, e, 'rest', true); // a holder that did not stop the steering itself
    sim.enqueue(steer(e, EAST, 2));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: false, reason: MOVEMENT_ERRORS.held });
    const ended = eventLog([report]).filter((ev) => ev.type === 'movement.steer_ended');
    expect(ended.map((ev) => ev.payload)).toMatchObject([{ seq: 1, reason: 'immobile' }]);
    expect(steerStateOf(sim.world, e)).toMatchObject({ seq: 2, active: false, ended: 'immobile' });
  });

  it('defence in depth: the steer system ends an active intent of a held entity (superseded), no step', () => {
    const sim = newSim();
    const e = place(sim);
    sim.enqueue(steer(e, EAST, 1));
    sim.step();
    const x = sim.world.require(e, Position).x;
    setMoveHold(sim.world, e, 'rest', true);
    const report = sim.step();
    const ended = eventLog([report]).filter((ev) => ev.type === 'movement.steer_ended');
    expect(ended.map((ev) => ev.payload)).toMatchObject([{ seq: 1, reason: 'superseded' }]);
    expect(sim.world.require(e, Position).x).toBe(x);
    expect(sim.world.get(e, Steer)?.active).toBe(false);
  });
});

describe('MoveHold and Immobile never lift each other', () => {
  it('lifting a hold keeps Immobile; lifting Immobile keeps the hold', () => {
    const sim = newSim();
    const e = place(sim);
    setImmobile(sim.world, e, true, 'effects');
    setMoveHold(sim.world, e, 'rest', true);
    setMoveHold(sim.world, e, 'rest', false);
    expect(sim.world.get(e, Immobile)).toEqual({ by: 'effects' });
    setMoveHold(sim.world, e, 'rest', true);
    setImmobile(sim.world, e, false, 'effects');
    expect(sim.world.get(e, MoveHold)).toEqual({ by: ['rest'] });
    sim.enqueue(moveTo(e, 60, 20));
    expect(sim.step().commands[0]?.result).toEqual({ ok: false, reason: MOVEMENT_ERRORS.held });
  });
});
