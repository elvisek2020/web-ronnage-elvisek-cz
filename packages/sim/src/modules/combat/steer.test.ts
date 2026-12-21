/**
 * M4.6 (ADR 0022, docs/milestones/M4.6.md §4.4): combat against and with keyboard steering.
 * Starting to steer cancels an own auto-attack (`command`); a chase after a steering target aims
 * one repath interval ahead of it and falls back to the standing goal when that lead point cannot
 * be planned. Seed 42, open test zone, hand-made mob entities; never real game content.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { Command, EntityId, Simulation, TickReport } from '../../core';
import {
  contextOf,
  createTestClass,
  createTestContent,
  createTestSimulation,
  createTestZone,
  eventLog,
  TEST_COMBAT_RULES,
} from '../../testing';
import { MovePath, MOVEMENT_COMMANDS, movementModule, MoveSpeed } from '../movement';
import { findPlayerEntity, PRESENCE_COMMANDS, presenceModule } from '../presence';
import { InZone, Position, spatialModule } from '../spatial';
import { CombatClock, CombatStats, Faction, Health, vitalsModule } from '../vitals';
import { AutoAttack, COMBAT_COMMANDS, combatModule, startAutoAttack } from './index';

const MODULES = [spatialModule, movementModule, presenceModule, vitalsModule, combatModule];
const ZONE = createTestZone({
  id: 'zone.test_open',
  spawn: { x: 50, z: 50 },
  size: { width: 200, depth: 200 },
});
const CLASS = createTestClass({
  id: 'class.test_fighter',
  zoneId: ZONE.id,
  baseHp: 2000,
  combat: { patk: 20, pdef: 10, atk_speed: 1, attack_range: 2 },
});
const LEAD_S = TEST_COMBAT_RULES.repath_interval_ms / 1000;
const E = 16_384;
const S = 0;

function content(): ContentBundle {
  return createTestContent({ zones: { [ZONE.id]: ZONE }, classes: { [CLASS.id]: CLASS } });
}

const newSim = (): Simulation =>
  createTestSimulation({ modules: MODULES, seed: 42, content: content() });

function spawnPlayer(sim: Simulation, x: number, z: number): EntityId {
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId: 'char-a',
      name: 'char-a',
      classId: CLASS.id,
      zoneId: ZONE.id,
      position: { x, z, heading: 0 },
    },
  });
  sim.step();
  const entity = findPlayerEntity(sim.world, 'char-a');
  if (entity === undefined) throw new Error('player expected');
  return entity;
}

function placeMob(sim: Simulation, x: number, z: number, mps = 3): EntityId {
  const { world } = sim;
  const e = world.createEntity();
  world.add(e, Position, { x, z, heading: 0 });
  world.add(e, InZone, { zoneId: ZONE.id });
  world.add(e, Health, { hp: 5000, maxHp: 5000 });
  world.add(e, CombatStats, { patk: 1, pdef: 5, atkSpeed: 1, attackRange: 1.5 });
  world.add(e, Faction, { id: 'monster' });
  world.add(e, CombatClock, { lastMs: Number.NEGATIVE_INFINITY });
  world.add(e, MoveSpeed, { mps });
  return e;
}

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

const pos = (sim: Simulation, e: EntityId) => sim.world.require(e, Position);
const stops = (reports: readonly TickReport[]) =>
  eventLog(reports)
    .filter((e) => e.type === 'combat.auto_attack_stopped')
    .map((e) => e.payload);

describe('combat: steering cancels the own auto-attack', () => {
  it('during the approach: the combat path stops (steered) and the attack ends with command', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 60, 50);
    sim.enqueue(attack(player, mob));
    sim.step();
    expect(sim.world.require(player, MovePath).by).toBe('combat');
    sim.enqueue(steer(player, S, 2));
    const r = sim.step();
    expect(
      r.events
        .filter((e) => e.type.startsWith('movement.') || e.type.startsWith('combat.auto'))
        .map((e) => e.type),
    ).toEqual([
      'movement.stopped',
      'movement.steer_started',
      'movement.steer_intent',
      'combat.auto_attack_stopped',
    ]);
    expect(stops([r])).toEqual([{ entity: player, target: mob, reason: 'command' }]);
    expect(sim.world.has(player, AutoAttack)).toBe(false);
    expect(sim.world.has(player, MovePath)).toBe(false);
  });

  it('while swinging in reach (no path): the attack ends with command, no further swings', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 51.5, 50);
    sim.enqueue(attack(player, mob));
    sim.step();
    sim.enqueue(steer(player, S, 2));
    const r = sim.step();
    expect(stops([r])).toEqual([{ entity: player, target: mob, reason: 'command' }]);
    const later: TickReport[] = [];
    for (let i = 0; i < 20; i++) {
      sim.enqueue(steer(player, S, 2));
      later.push(sim.step());
    }
    expect(
      eventLog(later).filter(
        (e) => e.type === 'combat.attack_resolved' && e.payload.src === player,
      ),
    ).toEqual([]);
  });

  it('attacking while steering supersedes the steering with the approach path', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 60, 50);
    sim.enqueue(steer(player, S, 1));
    sim.step();
    sim.enqueue(attack(player, mob, 2));
    const r = sim.step();
    const ended = eventLog([r]).filter((e) => e.type === 'movement.steer_ended');
    expect(ended.map((e) => e.payload)).toMatchObject([{ entity: player, reason: 'superseded' }]);
    expect(sim.world.require(player, MovePath).by).toBe('combat');
    expect(sim.world.has(player, AutoAttack)).toBe(true);
  });
});

describe('combat: an own attack and steering are exclusive (review fix security-1)', () => {
  const swingsOf = (reports: readonly TickReport[], src: EntityId) =>
    eventLog(reports).filter((e) => e.type === 'combat.attack_resolved' && e.payload.src === src);

  it('attacking a target in reach while steering ends the steering (superseded)', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 51.5, 50);
    sim.enqueue(steer(player, S, 1));
    sim.step();
    sim.enqueue(attack(player, mob, 2));
    const r = sim.step();
    expect(
      eventLog([r])
        .filter((e) => e.type === 'movement.steer_ended')
        .map((e) => e.payload),
    ).toMatchObject([{ entity: player, reason: 'superseded' }]);
    expect(sim.world.has(player, AutoAttack)).toBe(true);
    // Heartbeats of the ended intent never move the swinging attacker.
    const at = { ...pos(sim, player) };
    for (let i = 0; i < 10; i++) {
      sim.enqueue(steer(player, S, 1));
      sim.step();
    }
    expect(pos(sim, player).x).toBe(at.x);
    expect(pos(sim, player).z).toBe(at.z);
  });

  it('new-seq steering in reach after the attack cancels it: no swing while moving', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 51.5, 50);
    sim.enqueue(steer(player, S, 1));
    sim.step();
    sim.enqueue(attack(player, mob, 2));
    sim.step();
    const reports: TickReport[] = [];
    for (let i = 0; i < 60; i++) {
      // A modified client strafes back and forth inside reach with a new seq every 3 ticks.
      if (i % 3 === 0) sim.enqueue(steer(player, i % 6 === 0 ? S : 32_768, 3 + i));
      reports.push(sim.step());
    }
    expect(stops(reports)).toEqual([{ entity: player, target: mob, reason: 'command' }]);
    expect(sim.world.has(player, AutoAttack)).toBe(false);
    // Swings only before the first new intent (tick 0), never while the position changes.
    const firstCancel = reports.findIndex((r) =>
      r.events.some((e) => e.type === 'combat.auto_attack_stopped'),
    );
    expect(firstCancel).toBe(0);
    expect(swingsOf(reports.slice(firstCancel + 1), player)).toEqual([]);
  });

  it('a new direction while already steering also cancels an attack started meanwhile', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 51.5, 50);
    sim.enqueue(attack(player, mob, 1));
    sim.step();
    expect(sim.world.has(player, AutoAttack)).toBe(true);
    sim.enqueue(steer(player, S, 2));
    const r = sim.step();
    expect(stops([r])).toEqual([{ entity: player, target: mob, reason: 'command' }]);
  });
});

describe('combat: chasing a steering target', () => {
  it('aims one repath interval ahead of the steering velocity', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 40, 50);
    sim.enqueue(steer(player, E, 1));
    sim.step();
    expect(startAutoAttack(contextOf(sim), mob, player).ok).toBe(true);
    sim.enqueue(steer(player, E, 1));
    sim.step();
    const at = pos(sim, player);
    expect(at.x).toBe(51);
    expect(sim.world.require(mob, AutoAttack).goal).toEqual({ x: at.x + 5 * LEAD_S, z: at.z });
    expect(sim.world.require(mob, MovePath).by).toBe('combat');
  });

  it('a target pressed against a wall (moved=false) is chased at the standing goal', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 199.6, 50);
    const mob = placeMob(sim, 190, 50);
    sim.enqueue(steer(player, E, 1));
    sim.step(); // reaches the zone edge
    sim.enqueue(steer(player, E, 1));
    sim.step(); // pressed: no movement
    expect(startAutoAttack(contextOf(sim), mob, player).ok).toBe(true);
    sim.enqueue(steer(player, E, 1));
    sim.step();
    const at = pos(sim, player);
    const goal = sim.world.require(mob, AutoAttack).goal;
    // stand-off goal: attack_range 1.5 - approach_margin 0.3 = 1.2 m short of the target
    expect(goal?.x).toBeCloseTo(at.x - 1.2, 9);
    expect(goal?.z).toBeCloseTo(50, 9);
  });

  it('a lead point outside the zone falls back to the standing goal instead of target_lost', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 197.5, 50);
    const mob = placeMob(sim, 190, 50);
    sim.enqueue(steer(player, E, 1));
    sim.step();
    expect(startAutoAttack(contextOf(sim), mob, player).ok).toBe(true);
    sim.enqueue(steer(player, E, 1));
    const r = sim.step();
    const at = pos(sim, player);
    expect(at.x).toBe(198.5); // still moving: lead 198.5 + 2.5 = 201 is out of bounds
    expect(stops([r])).toEqual([]);
    const goal = sim.world.require(mob, AutoAttack).goal;
    expect(goal?.x).toBeCloseTo(at.x - 1.2, 9);
    expect(sim.world.require(mob, MovePath).by).toBe('combat');
  });

  it('a 5.5 m/s chaser catches a 5 m/s steering walker and swings', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 45, 50, 5.5);
    expect(startAutoAttack(contextOf(sim), mob, player).ok).toBe(true);
    const reports: TickReport[] = [];
    for (let i = 0; i < 150; i++) {
      sim.enqueue(steer(player, E, 1));
      reports.push(sim.step());
    }
    const swings = eventLog(reports).filter(
      (e) => e.type === 'combat.attack_resolved' && e.payload.src === mob,
    );
    expect(swings.length).toBeGreaterThan(0);
    expect(stops(reports)).toEqual([]);
  });

  it('a 3 m/s chaser never reaches a 5 m/s steering walker', () => {
    const sim = newSim();
    const player = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 46, 50, 3);
    expect(startAutoAttack(contextOf(sim), mob, player).ok).toBe(true);
    const reports: TickReport[] = [];
    for (let i = 0; i < 60; i++) {
      sim.enqueue(steer(player, E, 1));
      reports.push(sim.step());
    }
    expect(
      eventLog(reports).filter((e) => e.type === 'combat.attack_resolved' && e.payload.src === mob),
    ).toEqual([]);
  });
});
