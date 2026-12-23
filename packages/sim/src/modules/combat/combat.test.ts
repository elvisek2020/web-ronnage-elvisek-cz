/**
 * Scenario tests for `combat` (docs/milestones/M3.md §5.4): "given seed 42 + an open test zone, a
 * test class and hand-made mob entities, when target/attack/move commands run, then these swings,
 * paths and events follow". Never uses the real game content.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { resolveAttack } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import {
  createRng,
  type Command,
  type EntityId,
  type Simulation,
  type TickReport,
} from '../../core';
import {
  contextOf,
  createTestClass,
  createTestContent,
  createTestMap,
  createTestSimulation,
  createTestZone,
  eventLog,
  runTicks,
  TEST_COMBAT_RULES,
} from '../../testing';
import { MovePath, MOVEMENT_COMMANDS, movementModule, MoveSpeed, planMove } from '../movement';
import { findPlayerEntity, PRESENCE_COMMANDS, presenceModule } from '../presence';
import { InZone, Position, spatialModule } from '../spatial';
import { applyDamage, CombatClock, CombatStats, Faction, Health, vitalsModule } from '../vitals';
import {
  AutoAttack,
  autoAttackTargetOf,
  COMBAT_COMMANDS,
  COMBAT_ERRORS,
  combatModule,
  startAutoAttack,
  stopAutoAttack,
  isAutoAttacked,
  SwingTimer,
  Target,
} from './index';

const MODULES = [spatialModule, movementModule, presenceModule, vitalsModule, combatModule];
const ZONE = createTestZone({
  id: 'zone.test_open',
  spawn: { x: 50, z: 50 },
  size: { width: 200, depth: 200 },
});
const OTHER_ZONE = createTestZone({ id: 'zone.test_other', spawn: { x: 5, z: 5 } });
const CLASS = createTestClass({
  id: 'class.test_fighter',
  zoneId: ZONE.id,
  baseHp: 200,
  combat: { patk: 20, pdef: 10, atk_speed: 1, attack_range: 2 },
});

function content(): ContentBundle {
  return createTestContent({
    zones: { [ZONE.id]: ZONE, [OTHER_ZONE.id]: OTHER_ZONE },
    classes: { [CLASS.id]: CLASS },
  });
}

function newSim(seed = 42): Simulation {
  return createTestSimulation({ modules: MODULES, seed, content: content() });
}

/** Spawns a player through presence at (x, z) and returns its entity. */
function spawnPlayer(sim: Simulation, x: number, z: number, characterId = 'char-a'): EntityId {
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId,
      name: characterId,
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

interface MobOptions {
  hp?: number;
  pdef?: number;
  patk?: number;
  atkSpeed?: number;
  zoneId?: string;
}

/** A mob entity built by hand (what `spawn` creates). */
function placeMob(sim: Simulation, x: number, z: number, options: MobOptions = {}): EntityId {
  const { world } = sim;
  const hp = options.hp ?? 500;
  const e = world.createEntity();
  world.add(e, Position, { x, z, heading: 0 });
  world.add(e, InZone, { zoneId: options.zoneId ?? ZONE.id });
  world.add(e, Health, { hp, maxHp: hp });
  world.add(e, CombatStats, {
    patk: options.patk ?? 8,
    pdef: options.pdef ?? 5,
    atkSpeed: options.atkSpeed ?? 1,
    attackRange: 1.5,
  });
  world.add(e, Faction, { id: 'monster' });
  world.add(e, CombatClock, { lastMs: Number.NEGATIVE_INFINITY });
  world.add(e, MoveSpeed, { mps: 3 });
  return e;
}

const targetCmd = (actor: EntityId | null, entityId: unknown): Command => ({
  type: COMBAT_COMMANDS.target,
  actor,
  payload: { entityId },
});
const attackCmd = (actor: EntityId | null, entityId: unknown, seq?: number): Command => ({
  type: COMBAT_COMMANDS.attack,
  actor,
  payload: seq === undefined ? { entityId } : { entityId, seq },
});
const moveTo = (actor: EntityId, x: number, z: number): Command => ({
  type: MOVEMENT_COMMANDS.moveTo,
  actor,
  payload: { x, z },
});

type Swing = { tick: number; src: EntityId; dst: EntityId; dmg: number; miss: boolean };

function swings(reports: readonly TickReport[]): Swing[] {
  return reports.flatMap((r) =>
    r.events.flatMap((e) =>
      e.type === 'combat.attack_resolved'
        ? [
            {
              tick: r.tick,
              src: e.payload.src,
              dst: e.payload.dst,
              dmg: e.payload.dmg,
              miss: e.payload.miss,
            },
          ]
        : [],
    ),
  );
}

const combatEvents = (reports: readonly TickReport[]) =>
  eventLog(reports).filter((e) => e.type.startsWith('combat.auto_attack'));

describe('combat.target', () => {
  it('selecting emits combat.target_selected, clearing only combat.target_cleared', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 55, 50);
    sim.enqueue(targetCmd(p, mob));
    const first = sim.step();
    expect(first.commands[0]?.result).toEqual({ ok: true });
    expect(sim.world.get(p, Target)).toEqual({ entity: mob });
    sim.enqueue(targetCmd(p, null));
    const second = sim.step();
    expect(second.commands[0]?.result).toEqual({ ok: true });
    expect(sim.world.has(p, Target)).toBe(false);
    expect(eventLog([first]).filter((e) => e.type !== 'entity.created')).toEqual([
      { type: 'combat.target_selected', payload: { entity: p, target: mob } },
    ]);
    // M7 review fix: `skills` drops the auto-attack resume of a running cast on it.
    expect(eventLog([second])).toEqual([{ type: 'combat.target_cleared', payload: { entity: p } }]);
  });

  it('allows selecting a player (own faction) and a dead target', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const q = spawnPlayer(sim, 52, 50, 'char-b');
    const mob = placeMob(sim, 55, 50, { hp: 10 });
    applyDamage(contextOf(sim), mob, 10, null);
    sim.enqueue(targetCmd(p, q));
    sim.enqueue(targetCmd(p, mob));
    sim.enqueue(targetCmd(p, p));
    expect(sim.step().commands.map((c) => c.result)).toEqual([
      { ok: true },
      { ok: true },
      { ok: true },
    ]);
  });

  it('rejects in the order payload, actor, dead actor, not_found, out_of_range', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const dead = spawnPlayer(sim, 60, 60, 'char-dead');
    const far = placeMob(sim, 50, 95);
    const elsewhere = placeMob(sim, 50, 52, { zoneId: OTHER_ZONE.id });
    const bare = sim.world.createEntity();
    applyDamage(contextOf(sim), dead, 1000, null);
    const cmds: [Command, string][] = [
      [targetCmd(p, -1), COMBAT_ERRORS.invalid_payload],
      [targetCmd(p, 'x'), COMBAT_ERRORS.invalid_payload],
      [{ type: COMBAT_COMMANDS.target, actor: p, payload: {} }, COMBAT_ERRORS.invalid_payload],
      [targetCmd(null, far), COMBAT_ERRORS.invalid_actor],
      [targetCmd(bare, far), COMBAT_ERRORS.invalid_actor],
      [targetCmd(bare, null), COMBAT_ERRORS.invalid_actor],
      [targetCmd(dead, far), COMBAT_ERRORS.dead],
      [targetCmd(p, 999), COMBAT_ERRORS.not_found],
      [targetCmd(p, bare), COMBAT_ERRORS.not_found],
      [targetCmd(p, elsewhere), COMBAT_ERRORS.not_found],
      [targetCmd(p, far), COMBAT_ERRORS.out_of_range],
    ];
    for (const [cmd] of cmds) sim.enqueue(cmd);
    const results = sim.step().commands.map((c) => c.result);
    expect(results).toEqual(cmds.map(([, reason]) => ({ ok: false, reason })));
    expect(sim.world.has(p, Target)).toBe(false);
  });

  it('lets a dead actor clear its target', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 52, 50);
    sim.enqueue(targetCmd(p, mob));
    sim.step();
    applyDamage(contextOf(sim), p, 1000, mob);
    sim.enqueue(targetCmd(p, null));
    expect(sim.step().commands[0]?.result).toEqual({ ok: true });
    expect(sim.world.has(p, Target)).toBe(false);
  });

  it('clearing the target also ends a running auto-attack (command)', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 52, 50);
    sim.enqueue(attackCmd(p, mob));
    sim.step();
    sim.enqueue(targetCmd(p, null));
    const report = sim.step();
    expect(combatEvents([report])).toEqual([
      {
        type: 'combat.auto_attack_stopped',
        payload: { entity: p, target: mob, reason: 'command' },
      },
    ]);
    expect(swings([report])).toEqual([]);
  });
});

describe('combat.attack validation', () => {
  it('rejects in the order payload, actor, dead, not_found, not_attackable, out_of_range, target_dead', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const q = spawnPlayer(sim, 52, 50, 'char-b');
    const dead = spawnPlayer(sim, 60, 60, 'char-dead');
    const far = placeMob(sim, 50, 95);
    const corpse = placeMob(sim, 54, 50, { hp: 5 });
    const bare = sim.world.createEntity();
    const noFaction = placeMob(sim, 53, 50);
    sim.world.remove(noFaction, Faction);
    const ctx = contextOf(sim);
    applyDamage(ctx, dead, 1000, null);
    applyDamage(ctx, corpse, 5, null);
    const cmds: [Command, string][] = [
      [attackCmd(p, null), COMBAT_ERRORS.invalid_payload],
      [attackCmd(p, corpse, -1), COMBAT_ERRORS.invalid_payload],
      [attackCmd(p, 1.5), COMBAT_ERRORS.invalid_payload],
      [attackCmd(null, far), COMBAT_ERRORS.invalid_actor],
      [attackCmd(bare, far), COMBAT_ERRORS.invalid_actor],
      [attackCmd(dead, far), COMBAT_ERRORS.dead],
      [attackCmd(p, 999), COMBAT_ERRORS.not_found],
      [attackCmd(p, q), COMBAT_ERRORS.not_attackable],
      [attackCmd(p, p), COMBAT_ERRORS.not_attackable],
      [attackCmd(p, noFaction), COMBAT_ERRORS.not_attackable],
      [attackCmd(p, far), COMBAT_ERRORS.out_of_range],
      [attackCmd(p, corpse), COMBAT_ERRORS.target_dead],
    ];
    for (const [cmd] of cmds) sim.enqueue(cmd);
    const report = sim.step();
    expect(report.commands.map((c) => c.result)).toEqual(
      cmds.map(([, reason]) => ({ ok: false, reason })),
    );
    expect(sim.world.has(p, AutoAttack)).toBe(false);
    expect(combatEvents([report])).toEqual([]);
  });
});

describe('auto-attack in range', () => {
  it('swings at once, then every 1/atk_speed s on exact ticks', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50); // tick 1
    const mob = placeMob(sim, 51.5, 51.5); // d = 2.12 <= 2 + 0.5
    sim.enqueue(attackCmd(p, mob, 4));
    const reports = runTicks(sim, 25); // ticks 2..26
    expect(reports[0]?.commands[0]?.result).toEqual({ ok: true });
    expect(combatEvents(reports.slice(0, 1))).toEqual([
      { type: 'combat.auto_attack_started', payload: { entity: p, target: mob } },
    ]);
    expect(swings(reports).map((s) => s.tick)).toEqual([2, 12, 22]);
    expect(sim.world.get(p, AutoAttack)).toMatchObject({ target: mob, seq: 4 });
    expect(sim.world.get(p, Target)).toEqual({ entity: mob });
    expect(sim.world.get(p, SwingTimer)).toEqual({ readyAtMs: 3200 });
    expect(autoAttackTargetOf(sim.world, p)).toBe(mob);
    // faces the target
    expect(sim.world.get(p, Position)?.heading).toBeCloseTo(Math.PI / 4, 12);
  });

  it('uses exactly three rng draws per swing: deterministic damage for seed 42', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 51, 50, { hp: 100000, pdef: 30 });
    sim.enqueue(attackCmd(p, mob));
    const reports = runTicks(sim, 200);
    const rng = createRng(42);
    const expected = swings(reports).map(() => {
      const rolls = { miss: rng.next(), crit: rng.next(), variance: rng.next() };
      return resolveAttack({ patk: 20 }, { pdef: 30 }, rolls, TEST_COMBAT_RULES);
    });
    const got = eventLog(reports).flatMap((e) =>
      e.type === 'combat.attack_resolved'
        ? [{ dmg: e.payload.dmg, crit: e.payload.crit, miss: e.payload.miss }]
        : [],
    );
    expect(got).toHaveLength(20);
    expect(got).toEqual(expected);
    const total = got.reduce((sum, s) => sum + s.dmg, 0);
    expect(sim.world.get(mob, Health)?.hp).toBe(100000 - total);
    // A second run gives the same log.
    const again = newSim();
    const p2 = spawnPlayer(again, 50, 50);
    const mob2 = placeMob(again, 51, 50, { hp: 100000, pdef: 30 });
    again.enqueue(attackCmd(p2, mob2));
    expect(eventLog(runTicks(again, 200))).toEqual(eventLog(reports));
  });

  it('re-sending attack never swings faster than the SwingTimer (also after stopping)', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 51, 50);
    const reports: TickReport[] = [];
    for (let i = 0; i < 15; i++) {
      sim.enqueue(attackCmd(p, mob, i));
      if (i === 3) sim.enqueue(targetCmd(p, null)); // stops the auto-attack
      reports.push(sim.step());
    }
    expect(swings(reports).map((s) => s.tick)).toEqual([2, 12]);
    // Only the first attack and the restart after the stop emit `started`.
    expect(combatEvents(reports).map((e) => e.type)).toEqual([
      'combat.auto_attack_started',
      'combat.auto_attack_stopped',
      'combat.auto_attack_started',
    ]);
  });

  it('switching targets emits started without stopped', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const a = placeMob(sim, 51, 50);
    const b = placeMob(sim, 49, 50);
    sim.enqueue(attackCmd(p, a));
    sim.step();
    sim.enqueue(attackCmd(p, b));
    const report = sim.step();
    expect(combatEvents([report])).toEqual([
      { type: 'combat.auto_attack_started', payload: { entity: p, target: b } },
    ]);
    expect(sim.world.get(p, AutoAttack)?.target).toBe(b);
  });

  it('a miss marks both entities in combat without damage', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 51, 50, { hp: 100000 });
    sim.enqueue(attackCmd(p, mob));
    const reports = runTicks(sim, 400);
    const miss = swings(reports).find((s) => s.miss);
    if (!miss) throw new Error('expected at least one miss in 40 swings');
    expect(miss.dmg).toBe(0);
    const missReport = reports.find((r) => r.tick === miss.tick);
    expect(missReport?.events.map((e) => e.type)).not.toContain('vitals.damaged');
  });
});

describe('auto-attack approach', () => {
  it('given seed 42 and a target 10 m away, walks a combat path with the attack seq, halts in reach and swings', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50); // tick 1
    const mob = placeMob(sim, 60, 50);
    sim.enqueue(attackCmd(p, mob, 9));
    const first = sim.step(); // tick 2: started + approach planned
    const firstLog = eventLog([first]).filter((e) => e.type !== 'entity.created');
    expect(firstLog.map((e) => e.type)).toEqual(['combat.auto_attack_started', 'movement.started']);
    expect(firstLog[1]?.payload).toMatchObject({
      entity: p,
      seq: 9,
      points: [
        { x: 50, z: 50 },
        { x: 58.3, z: 50 },
      ],
    });
    expect(sim.world.get(p, MovePath)).toMatchObject({ by: 'combat', seq: 9 });
    expect(sim.world.get(p, AutoAttack)).toMatchObject({
      goal: { x: 58.3, z: 50 },
      repathAtMs: 700,
    });
    const reports = runTicks(sim, 20);
    // x = 50 + 0.5 per tick from tick 3: 57.5 (d = 2.5 = reach) at tick 17
    const halt = eventLog(reports).find((e) => e.type === 'movement.stopped');
    expect(halt?.payload).toMatchObject({ entity: p, reason: 'halted', x: 57.5, z: 50 });
    expect(swings(reports)[0]).toMatchObject({ tick: 17, src: p, dst: mob });
    expect(sim.world.has(p, MovePath)).toBe(false);
    expect(sim.world.get(p, Position)).toMatchObject({ x: 57.5, z: 50 });
  });

  it('given a target walking away, re-plans a running path at most every repath_interval_ms, re-plans on arrival, and lands swings', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 60, 50);
    expect(planMove(contextOf(sim), mob, { x: 120, z: 50 })).toEqual({ ok: true });
    sim.enqueue(attackCmd(p, mob));
    const reports = runTicks(sim, 120);
    // While one combat path keeps running (no stop in between), re-plans are >= 5 ticks apart.
    const marks = reports.flatMap((r) =>
      r.events.flatMap((e) =>
        (e.type === 'movement.started' || e.type === 'movement.stopped') && e.payload.entity === p
          ? [{ tick: r.tick, type: e.type }]
          : [],
      ),
    );
    let running = 0;
    for (let i = 1; i < marks.length; i++) {
      const prev = marks[i - 1]!;
      const cur = marks[i]!;
      if (prev.type === 'movement.started' && cur.type === 'movement.started') {
        expect(cur.tick - prev.tick).toBeGreaterThanOrEqual(5);
        running += 1;
      }
    }
    // M4.5: the chase aims ahead of the walking target (its path one repath interval on), so it
    // reaches it after fewer re-plans than the M3 stand-off goal did.
    expect(running).toBeGreaterThanOrEqual(3);
    expect(swings(reports).length).toBeGreaterThan(0);
    expect(sim.world.has(p, AutoAttack)).toBe(true);
  });

  it('given a walking target, aims at its path one repath interval ahead, without the stand-off (M4.5)', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 60, 50); // MoveSpeed 3
    expect(planMove(contextOf(sim), mob, { x: 61, z: 56 })).toEqual({ ok: true });
    sim.enqueue(attackCmd(p, mob));
    sim.step();
    // the goal lies 1.5 m (3 m/s x 0.5 s) further along the mob's straight path to (61, 56)
    const at = sim.world.require(mob, Position);
    const dir = { x: 1 / Math.sqrt(37), z: 6 / Math.sqrt(37) };
    const goal = sim.world.require(p, AutoAttack).goal;
    expect(goal?.x).toBeCloseTo(at.x + dir.x * 1.5, 9);
    expect(goal?.z).toBeCloseTo(at.z + dir.z * 1.5, 9);
    // a lead longer than the remaining path ends at the target's destination
    runTicks(sim, 4);
    const late = sim.world.require(p, AutoAttack).goal;
    expect(late === null || (late.x <= 61 + 1e-9 && late.z <= 56 + 1e-9)).toBe(true);
  });

  it('given a busy path search, keeps the auto-attack and retries every repath_interval_ms', () => {
    const base = content();
    const sim = createTestSimulation({
      modules: MODULES,
      seed: 42,
      content: {
        ...base,
        balance: {
          ...base.balance,
          movement: {
            ...base.balance.movement,
            search_budget_per_tick: 1,
            search_nodes_when_busy: 1,
          },
        },
      },
    });
    const walker = spawnPlayer(sim, 20, 20, 'char-walker');
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 60, 50);
    // The walker's move_to (a command, before combat.update) uses up the zone budget every tick.
    const busyStep = (i: number) => {
      sim.enqueue(moveTo(walker, i % 2 === 0 ? 30 : 10, 20));
      return sim.step();
    };
    sim.enqueue(attackCmd(p, mob));
    const first = busyStep(0); // tick 3
    expect(first.commands.map((c) => c.result)).toEqual([{ ok: true }, { ok: true }]);
    expect(sim.world.get(p, AutoAttack)).toMatchObject({ goal: null, repathAtMs: 800 });
    for (let i = 1; i <= 4; i++) busyStep(i); // ticks 4..7: waiting
    expect(sim.world.get(p, AutoAttack)?.repathAtMs).toBe(800);
    busyStep(5); // tick 8: retried, busy again
    expect(sim.world.get(p, AutoAttack)).toMatchObject({ goal: null, repathAtMs: 1300 });
    expect(sim.world.has(p, MovePath)).toBe(false);
    sim.step(); // no other search this tick -> still waiting until 1300
    expect(sim.world.has(p, MovePath)).toBe(false);
    runTicks(sim, 4); // tick 13 = 1300 ms: plans
    expect(sim.world.get(p, MovePath)).toMatchObject({ by: 'combat' });
  });

  it('given a stand-off point inside a wall, retries with the own position of the target (M4.13)', () => {
    // 30 × 20 m, a 5.5 × 6 m rock between the archer and its target: the stand-off point of a 10 m
    // attack lies in the middle of the rock, farther than snap_radius_m from any walkable cell.
    const rows = Array.from({ length: 40 }, (_, row) =>
      Array.from({ length: 60 }, (_, col) =>
        col >= 9 && col < 20 && row >= 14 && row < 26 ? '#' : '.',
      ).join(''),
    );
    const map = createTestMap('map.test_rock', rows);
    const zone = createTestZone({ id: ZONE.id, spawn: { x: 3, z: 10 }, map });
    const sim = createTestSimulation({
      modules: MODULES,
      seed: 42,
      content: createTestContent({
        zones: { [zone.id]: zone },
        maps: { [map.id]: map },
        classes: {
          [CLASS.id]: createTestClass({
            id: CLASS.id,
            zoneId: zone.id,
            combat: { patk: 20, pdef: 10, atk_speed: 1, attack_range: 10 },
          }),
        },
      }),
    });
    const p = spawnPlayer(sim, 3, 10);
    const mob = placeMob(sim, 17, 10);
    sim.enqueue(attackCmd(p, mob, 5));
    const reports = [sim.step()];
    expect(combatEvents(reports).map((e) => e.type)).toEqual(['combat.auto_attack_started']);
    expect(sim.world.get(p, AutoAttack)?.goal).toEqual({ x: 17, z: 10 });
    expect(sim.world.get(p, MovePath)).toMatchObject({ by: 'combat', seq: 5 });
    reports.push(...runTicks(sim, 40));
    // It still halts as soon as it is in reach and swings.
    expect(swings(reports).filter((s) => s.src === p).length).toBeGreaterThan(0);
    const at = sim.world.require(p, Position);
    expect(Math.hypot(17 - at.x, 10 - at.z)).toBeGreaterThan(9.5);
    expect(sim.world.get(p, AutoAttack)?.target).toBe(mob);
  });

  it('given an unreachable approach (detour over the chase limit), stops with target_lost', () => {
    const base = content();
    const sim = createTestSimulation({
      modules: MODULES,
      seed: 42,
      content: {
        ...base,
        balance: { ...base.balance, combat: { ...base.balance.combat, max_chase_path_m: 3 } },
      },
    });
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 60, 50);
    sim.enqueue(attackCmd(p, mob));
    const report = sim.step();
    expect(combatEvents([report]).map((e) => e.payload)).toEqual([
      { entity: p, target: mob },
      { entity: p, target: mob, reason: 'target_lost', unreachable: true },
    ]);
  });

  it('move_to during the approach cancels with command (path replaced, not stopped)', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 60, 50);
    sim.enqueue(attackCmd(p, mob));
    sim.step();
    sim.enqueue(moveTo(p, 40, 40));
    const report = sim.step();
    expect(combatEvents([report])).toEqual([
      {
        type: 'combat.auto_attack_stopped',
        payload: { entity: p, target: mob, reason: 'command' },
      },
    ]);
    expect(eventLog([report]).map((e) => e.type)).not.toContain('movement.stopped');
    expect(sim.world.get(p, MovePath)).not.toHaveProperty('by');
    expect(sim.world.has(p, AutoAttack)).toBe(false);
    expect(sim.world.get(p, Target)).toEqual({ entity: mob });
  });

  it('move_to while swinging in range cancels with command', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 51, 50);
    sim.enqueue(attackCmd(p, mob));
    sim.step();
    sim.enqueue(moveTo(p, 40, 40));
    const reports = runTicks(sim, 20);
    expect(combatEvents(reports)).toEqual([
      {
        type: 'combat.auto_attack_stopped',
        payload: { entity: p, target: mob, reason: 'command' },
      },
    ]);
    expect(swings(reports)).toEqual([]);
  });

  it('stop during the approach cancels with command', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 60, 50);
    sim.enqueue(attackCmd(p, mob));
    sim.step();
    sim.enqueue({ type: MOVEMENT_COMMANDS.stop, actor: p, payload: {} });
    const report = sim.step();
    expect(eventLog([report]).map((e) => e.type)).toEqual([
      'movement.stopped',
      'movement.stop_requested',
      'combat.auto_attack_stopped',
    ]);
    expect(combatEvents([report])[0]?.payload).toMatchObject({ reason: 'command' });
    expect(sim.world.has(p, MovePath)).toBe(false);
  });

  it('stop while swinging in reach (no path) cancels with command and no further swings', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 51, 50);
    sim.enqueue(attackCmd(p, mob));
    runTicks(sim, 5);
    expect(sim.world.has(p, MovePath)).toBe(false);
    expect(sim.world.has(p, AutoAttack)).toBe(true);
    sim.enqueue({ type: MOVEMENT_COMMANDS.stop, actor: p, payload: {} });
    const reports = [sim.step(), ...runTicks(sim, 40)];
    expect(reports[0]?.commands[0]?.result).toEqual({ ok: true });
    expect(combatEvents(reports)).toEqual([
      {
        type: 'combat.auto_attack_stopped',
        payload: { entity: p, target: mob, reason: 'command' },
      },
    ]);
    expect(swings(reports)).toEqual([]);
    expect(sim.world.has(p, AutoAttack)).toBe(false);
    expect(sim.world.get(p, Target)).toEqual({ entity: mob });
  });

  it('isAutoAttacked reports whether anyone auto-attacks the entity', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 60, 50);
    expect(isAutoAttacked(sim.world, mob)).toBe(false);
    sim.enqueue(attackCmd(p, mob));
    sim.step();
    expect(isAutoAttacked(sim.world, mob)).toBe(true);
    expect(isAutoAttacked(sim.world, p)).toBe(false);
    sim.enqueue(targetCmd(p, null));
    sim.step();
    expect(isAutoAttacked(sim.world, mob)).toBe(false);
  });

  it('stopAutoAttack halts only a combat path and reports false when idle', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 60, 50);
    const ctx = contextOf(sim);
    expect(stopAutoAttack(ctx, p, 'leash')).toBe(false);
    expect(startAutoAttack(ctx, p, mob)).toEqual({ ok: true });
    sim.step(); // approach planned
    expect(stopAutoAttack(ctx, p, 'leash')).toBe(true);
    expect(sim.world.has(p, MovePath)).toBe(false);
    expect(eventLog([sim.step()]).map((e) => [e.type, e.payload])).toEqual([
      ['movement.stopped', expect.objectContaining({ entity: p, reason: 'halted' })],
      ['combat.auto_attack_stopped', { entity: p, target: mob, reason: 'leash' }],
    ]);
  });
});

describe('auto-attack end conditions', () => {
  it('target death: attack_resolved (killed) -> damaged -> died -> stopped target_died', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 51, 50, { hp: 30 });
    sim.enqueue(attackCmd(p, mob));
    const reports = runTicks(sim, 40);
    const log = eventLog(reports).filter((e) => !e.type.startsWith('movement.'));
    const killIndex = log.findIndex((e) => e.type === 'combat.attack_resolved' && e.payload.killed);
    expect(killIndex).toBeGreaterThan(0);
    expect(log.slice(killIndex).map((e) => e.type)).toEqual([
      'combat.attack_resolved',
      'vitals.damaged',
      'vitals.died',
      'combat.auto_attack_stopped',
    ]);
    expect(log.at(-1)?.payload).toEqual({ entity: p, target: mob, reason: 'target_died' });
    expect(sim.world.get(mob, Health)?.hp).toBe(0);
    expect(sim.world.has(p, AutoAttack)).toBe(false);
    // killed is true exactly on the killing swing
    expect(log.filter((e) => e.type === 'combat.attack_resolved' && e.payload.killed)).toHaveLength(
      1,
    );
  });

  it('attacker death: stopped attacker_died; attacks on the dead entity stop with target_died', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 51, 50);
    const ctx = contextOf(sim);
    sim.enqueue(attackCmd(p, mob));
    sim.step();
    expect(startAutoAttack(ctx, mob, p)).toEqual({ ok: true });
    applyDamage(ctx, p, 1000, mob);
    const report = sim.step();
    expect(combatEvents([report]).map((e) => e.payload)).toEqual([
      { entity: mob, target: p },
      { entity: p, target: mob, reason: 'attacker_died' },
      { entity: mob, target: p, reason: 'target_died' },
    ]);
    expect(sim.world.has(p, AutoAttack)).toBe(false);
    expect(sim.world.has(mob, AutoAttack)).toBe(false);
  });

  it('destroyed target: stopped target_lost, Targets cleared silently', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const q = spawnPlayer(sim, 52, 52, 'char-b');
    const mob = placeMob(sim, 51, 50);
    sim.enqueue(attackCmd(p, mob));
    sim.enqueue(targetCmd(q, mob));
    sim.step();
    sim.world.destroyEntity(mob);
    const report = sim.step();
    expect(combatEvents([report])).toEqual([
      {
        type: 'combat.auto_attack_stopped',
        payload: { entity: p, target: mob, reason: 'target_lost' },
      },
    ]);
    expect(sim.world.has(p, Target)).toBe(false);
    expect(sim.world.has(q, Target)).toBe(false);
  });

  it('target farther than max_target_distance_m: stopped target_lost on the next update', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 51, 50);
    sim.enqueue(attackCmd(p, mob));
    sim.step();
    sim.world.add(mob, Position, { x: 50, z: 91, heading: 0 });
    const report = sim.step();
    expect(combatEvents([report])[0]?.payload).toEqual({
      entity: p,
      target: mob,
      reason: 'target_lost',
    });
  });

  it('target moved to another zone: stopped target_lost', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 51, 50);
    sim.enqueue(attackCmd(p, mob));
    sim.step();
    sim.world.add(mob, InZone, { zoneId: OTHER_ZONE.id });
    expect(combatEvents([sim.step()])[0]?.payload).toMatchObject({ reason: 'target_lost' });
  });

  it('a mob fighting back swings at the player too (both sides, ascending ids)', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    const mob = placeMob(sim, 51, 50);
    sim.enqueue(attackCmd(p, mob));
    sim.step();
    expect(startAutoAttack(contextOf(sim), mob, p)).toEqual({ ok: true });
    const reports = runTicks(sim, 11);
    expect(swings(reports).map((s) => [s.tick, s.src])).toEqual([
      [3, mob],
      [12, p],
      [13, mob],
    ]);
  });
});

describe('crit chance from CombatStats (M4)', () => {
  const DEX_CLASS = createTestClass({
    id: 'class.test_duelist',
    zoneId: ZONE.id,
    baseHp: 200,
    combat: { patk: 20, pdef: 10, atk_speed: 1, attack_range: 2 },
    attributes: { dex: 60 },
  });

  function dexSim(): Simulation {
    return createTestSimulation({
      modules: MODULES,
      content: createTestContent({
        zones: { [ZONE.id]: ZONE },
        classes: { [DEX_CLASS.id]: DEX_CLASS },
      }),
    });
  }

  it('a high-DEX player crits on rolls that miss the balance crit chance', () => {
    const sim = dexSim();
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        characterId: 'char-d',
        name: 'Duelist',
        classId: DEX_CLASS.id,
        zoneId: ZONE.id,
        position: { x: 50, z: 50, heading: 0 },
      },
    });
    sim.step();
    const p = findPlayerEntity(sim.world, 'char-d');
    if (p === undefined) throw new Error('player expected');
    // atk speed 1 * (1 + 50 * 0.01) = 1.5 per second; crit 0.08 + 50 * 0.004 = 0.28.
    const stats = sim.world.require(p, CombatStats);
    expect(stats.critChance).toBe(0.28);
    // Dexterity also raises the attack speed; the swing cadence is not under test here.
    const mob = placeMob(sim, 51, 50, { hp: 1_000_000, pdef: 30 });
    sim.enqueue(attackCmd(p, mob));
    const reports = runTicks(sim, 400);
    const rng = createRng(42);
    const rolled = swings(reports).map(() => ({
      miss: rng.next(),
      crit: rng.next(),
      variance: rng.next(),
    }));
    const got = eventLog(reports).flatMap((e) =>
      e.type === 'combat.attack_resolved' ? [{ crit: e.payload.crit, miss: e.payload.miss }] : [],
    );
    expect(got.length).toBeGreaterThan(20);
    const rules = { ...TEST_COMBAT_RULES, crit_chance: 0.28 };
    expect(got).toEqual(
      rolled.map((r) => {
        const { crit, miss } = resolveAttack({ patk: stats.patk }, { pdef: 30 }, r, rules);
        return { crit, miss };
      }),
    );
    const extraCrits = rolled.filter(
      (r, i) => got[i]?.crit && r.crit >= TEST_COMBAT_RULES.crit_chance,
    );
    expect(extraCrits.length).toBeGreaterThan(0);
  });

  it('mobs without critChance use balance.combat.crit_chance', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, 50, 50);
    sim.world.add(p, Health, { hp: 1_000_000, maxHp: 1_000_000 });
    const mob = placeMob(sim, 51, 50, { hp: 1_000_000 });
    expect(sim.world.get(mob, CombatStats)?.critChance).toBeUndefined();
    startAutoAttack(contextOf(sim), mob, p);
    const reports = runTicks(sim, 400);
    const rng = createRng(42);
    const mobSwings = eventLog(reports).flatMap((e) =>
      e.type === 'combat.attack_resolved' ? [e.payload] : [],
    );
    expect(mobSwings.length).toBeGreaterThan(20);
    for (const s of mobSwings) {
      const rolls = { miss: rng.next(), crit: rng.next(), variance: rng.next() };
      expect(s.src).toBe(mob);
      expect(s.crit).toBe(!s.miss && rolls.crit < TEST_COMBAT_RULES.crit_chance);
    }
  });
});
