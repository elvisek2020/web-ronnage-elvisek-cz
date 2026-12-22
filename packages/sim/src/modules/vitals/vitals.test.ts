/**
 * Scenario tests for `vitals` (docs/milestones/M3.md §5.3): "given seed 42 + an open test zone and
 * a test class, when players spawn, take damage, regenerate and respawn, then these components and
 * events follow". Never uses the real game content.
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
  runTicks,
} from '../../testing';
import {
  Immobile,
  isMoving,
  MOVEMENT_COMMANDS,
  MOVEMENT_ERRORS,
  movementModule,
  MoveSpeed,
} from '../movement';
import {
  findPlayerEntity,
  PRESENCE_COMMANDS,
  presenceModule,
  type SpawnPayload,
} from '../presence';
import { InZone, Position, spatialModule } from '../spatial';
import {
  applyDamage,
  applyStats,
  CombatClock,
  CombatStats,
  Dead,
  Faction,
  GearBonus,
  gearBonusOfEntity,
  healFull,
  Health,
  hpPercent,
  isAlive,
  isInCombat,
  Mana,
  markInCombat,
  applyHeal,
  effectiveCombatStats,
  REGEN_FACTOR_RANGE,
  RegenFactor,
  regenFactorOf,
  restoreVitals,
  setGearBonus,
  setRegenFactor,
  setStatModifiers,
  spendMana,
  StatModifiers,
  VITALS_COMMANDS,
  VITALS_ERRORS,
  vitalsModule,
} from './index';

const MODULES = [spatialModule, movementModule, presenceModule, vitalsModule];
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
  combat: { patk: 20, pdef: 12, atk_speed: 1.25, attack_range: 2 },
});

function content(): ContentBundle {
  return createTestContent({ zones: { [ZONE.id]: ZONE }, classes: { [CLASS.id]: CLASS } });
}

function newSim(): Simulation {
  return createTestSimulation({ modules: MODULES, seed: 42, content: content() });
}

const spawnCmd = (overrides: Partial<SpawnPayload> = {}): Command => ({
  type: PRESENCE_COMMANDS.spawn,
  actor: null,
  payload: {
    characterId: 'char-a',
    name: 'Bořivoj',
    classId: CLASS.id,
    zoneId: ZONE.id,
    position: { x: 10, z: 20, heading: 1 },
    ...overrides,
  } satisfies SpawnPayload,
});

/** Spawns a player through presence and returns its entity. */
function spawnPlayer(sim: Simulation, overrides: Partial<SpawnPayload> = {}): EntityId {
  sim.enqueue(spawnCmd(overrides));
  const report = sim.step();
  expect(report.commands[0]?.result).toEqual({ ok: true });
  const entity = findPlayerEntity(sim.world, overrides.characterId ?? 'char-a');
  if (entity === undefined) throw new Error('player expected');
  return entity;
}

/** Health/Mana right after `vitals` handled `presence.player_entered` (before regen runs). */
function captureEntered(sim: Simulation): { hp?: number; mp?: number } {
  const seen: { hp?: number; mp?: number } = {};
  sim.bus.on('presence.player_entered', ({ entity }) => {
    seen.hp = sim.world.get(entity, Health)?.hp;
    seen.mp = sim.world.get(entity, Mana)?.mp;
  });
  return seen;
}

/** A mob-like entity built by hand (what `spawn` creates). */
function placeMob(sim: Simulation, x: number, z: number, hp = 50): EntityId {
  const { world } = sim;
  const e = world.createEntity();
  world.add(e, Position, { x, z, heading: 0 });
  world.add(e, InZone, { zoneId: ZONE.id });
  world.add(e, Health, { hp, maxHp: hp });
  world.add(e, CombatStats, { patk: 5, pdef: 5, atkSpeed: 1, attackRange: 1.5 });
  world.add(e, Faction, { id: 'monster' });
  world.add(e, CombatClock, { lastMs: Number.NEGATIVE_INFINITY });
  world.add(e, MoveSpeed, { mps: 4 });
  return e;
}

const respawnCmd = (actor: EntityId | null, payload: unknown = {}): Command => ({
  type: VITALS_COMMANDS.respawn,
  actor,
  payload,
});

const types = (reports: readonly TickReport[]) => eventLog(reports).map((e) => e.type);

describe('vitals on presence.player_entered', () => {
  it('given no saved vitals, gives full Health/Mana, class CombatStats, Faction player, CombatClock -Infinity', () => {
    const sim = newSim();
    const e = spawnPlayer(sim);
    expect(sim.world.get(e, Health)).toEqual({ hp: 1000, maxHp: 1000 });
    expect(sim.world.get(e, Mana)).toEqual({ mp: 500, maxMp: 500 });
    expect(sim.world.get(e, CombatStats)).toEqual({
      patk: 20,
      pdef: 12,
      atkSpeed: 1.25,
      attackRange: 2,
      // M4: level 1 with neutral attributes = class base numbers + balance crit chance.
      critChance: 0.08,
      // M7: magic attack / defence (test class: 0).
      matk: 0,
      mdef: 0,
    });
    expect(sim.world.get(e, Faction)).toEqual({ id: 'player' });
    expect(sim.world.get(e, CombatClock)).toEqual({ lastMs: Number.NEGATIVE_INFINITY });
    expect(isAlive(sim.world, e)).toBe(true);
  });

  it('given saved vitals, rounds them (regen then adds one tick: 2 HP, 1 MP)', () => {
    const sim = newSim();
    const seen = captureEntered(sim);
    const e = spawnPlayer(sim, { vitals: { hp: 42.6, mp: 7.2 } });
    expect(seen).toEqual({ hp: 43, mp: 7 });
    expect(sim.world.get(e, Health)).toEqual({ hp: 45, maxHp: 1000 });
    expect(sim.world.get(e, Mana)).toEqual({ mp: 8, maxMp: 500 });
  });

  it.each([
    ['above max', { hp: 5000, mp: 900 }, { hp: 1000, mp: 500 }],
    ['tiny hp, negative mp', { hp: 0.4, mp: -5 }, { hp: 1, mp: 0 }],
  ])('given saved vitals %s, clamps hp to 1..maxHp and mp to 0..maxMp', (_, saved, expected) => {
    const sim = newSim();
    const seen = captureEntered(sim);
    spawnPlayer(sim, { vitals: saved });
    expect(seen).toEqual(expected);
  });

  it('given a dead save, spawns at the spawn point with full HP/MP', () => {
    const sim = newSim();
    const e = spawnPlayer(sim, { vitals: { hp: 0, mp: 3 } });
    expect(sim.world.get(e, Position)).toEqual({ x: 50, z: 50, heading: 0 });
    expect(sim.world.get(e, Health)).toEqual({ hp: 1000, maxHp: 1000 });
    expect(sim.world.get(e, Mana)).toEqual({ mp: 500, maxMp: 500 });
  });
});

describe('applyDamage', () => {
  it('lowers HP, marks both in combat and emits damaged', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const mob = placeMob(sim, 12, 20);
    const ctx = contextOf(sim);
    expect(applyDamage(ctx, p, 30.9, mob)).toEqual({ hp: 970, died: false });
    expect(sim.world.get(p, Health)).toEqual({ hp: 970, maxHp: 1000 });
    expect(sim.world.get(p, CombatClock)).toEqual({ lastMs: sim.clock.nowMs });
    expect(sim.world.get(mob, CombatClock)).toEqual({ lastMs: sim.clock.nowMs });
    expect(eventLog([sim.step()])).toContainEqual({
      type: 'vitals.damaged',
      payload: { entity: p, source: mob, amount: 30, hp: 970, maxHp: 1000 },
    });
  });

  it.each([0, 0.9, -5, Number.NaN])('given amount %s, does nothing', (amount) => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    expect(applyDamage(contextOf(sim), p, amount, null)).toEqual({ hp: 1000, died: false });
    expect(sim.world.get(p, CombatClock)?.lastMs).toBe(Number.NEGATIVE_INFINITY);
    expect(types([sim.step()])).not.toContain('vitals.damaged');
  });

  it('given an unknown entity or one without Health, returns hp 0 without events', () => {
    const sim = newSim();
    const bare = sim.world.createEntity();
    expect(applyDamage(contextOf(sim), 999, 10, null)).toEqual({ hp: 0, died: false });
    expect(applyDamage(contextOf(sim), bare, 10, null)).toEqual({ hp: 0, died: false });
    expect(types([sim.step()])).toEqual(['entity.created']);
  });

  it('at 0 HP: damaged then stopped (halted) then died; Dead, Immobile, no path', () => {
    const sim = newSim();
    const mob = placeMob(sim, 30, 30, 20);
    const p = spawnPlayer(sim);
    sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: mob, payload: { x: 60, z: 30 } });
    sim.step();
    expect(isMoving(sim.world, mob)).toBe(true);
    const ctx = contextOf(sim);
    const at = sim.clock.nowMs;
    expect(applyDamage(ctx, mob, 25, p)).toEqual({ hp: 0, died: true });
    expect(sim.world.get(mob, Health)?.hp).toBe(0);
    expect(sim.world.get(mob, Dead)).toEqual({ atMs: at, killer: p });
    expect(sim.world.get(mob, Immobile)).toEqual({ by: 'vitals' });
    expect(isMoving(sim.world, mob)).toBe(false);
    expect(isAlive(sim.world, mob)).toBe(false);
    const x = sim.world.require(mob, Position).x;
    expect(eventLog([sim.step()]).map((e) => [e.type, e.payload])).toEqual([
      ['vitals.damaged', { entity: mob, source: p, amount: 25, hp: 0, maxHp: 20 }],
      ['movement.stopped', { entity: mob, reason: 'halted', x, z: 30, heading: Math.PI / 2 }],
      ['vitals.died', { entity: mob, killer: p, x, z: 30 }],
    ]);
  });

  it('given a dead target, is a no-op', () => {
    const sim = newSim();
    const mob = placeMob(sim, 30, 30, 20);
    const ctx = contextOf(sim);
    applyDamage(ctx, mob, 20, null);
    sim.step();
    expect(applyDamage(ctx, mob, 5, null)).toEqual({ hp: 0, died: false });
    expect(types([sim.step()])).toEqual([]);
  });

  it('given a dead player, move_to is rejected as immobile', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    applyDamage(contextOf(sim), p, 5000, null);
    sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: p, payload: { x: 30, z: 30 } });
    expect(sim.step().commands[0]?.result).toEqual({
      ok: false,
      reason: MOVEMENT_ERRORS.immobile,
    });
  });
});

describe('healFull, markInCombat, hpPercent', () => {
  it('healFull restores HP and MP of an alive entity, not of a dead one', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, { vitals: { hp: 10, mp: 1 } });
    const mob = placeMob(sim, 30, 30, 20);
    const ctx = contextOf(sim);
    healFull(ctx, p);
    expect(sim.world.get(p, Health)).toEqual({ hp: 1000, maxHp: 1000 });
    expect(sim.world.get(p, Mana)).toEqual({ mp: 500, maxMp: 500 });
    applyDamage(ctx, mob, 20, null);
    healFull(ctx, mob);
    expect(sim.world.get(mob, Health)?.hp).toBe(0);
  });

  it('markInCombat only touches entities with Health', () => {
    const sim = newSim();
    const bare = sim.world.createEntity();
    markInCombat(contextOf(sim), bare);
    expect(sim.world.has(bare, CombatClock)).toBe(false);
  });

  it('isInCombat is true for out_of_combat_s after a hit, false before and after', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    expect(isInCombat(sim, p)).toBe(false); // CombatClock -Infinity after entering
    markInCombat(contextOf(sim), p);
    expect(isInCombat(sim, p)).toBe(true);
    const quietTicks = (sim.content.balance.regen.out_of_combat_s * 1000) / sim.tickMs;
    for (let i = 0; i < quietTicks - 1; i++) sim.step();
    expect(isInCombat(sim, p)).toBe(true);
    sim.step();
    expect(isInCombat(sim, p)).toBe(false);
    expect(isInCombat(sim, sim.world.createEntity())).toBe(false);
  });

  it.each([
    [100, 100, 100],
    [1, 1000, 1],
    [999, 1000, 100],
    [50, 100, 50],
    [0, 100, 0],
    [5, 0, 0],
  ])('hpPercent(%s, %s) = %s', (hp, max, pct) => {
    expect(hpPercent(hp, max)).toBe(pct);
  });
});

describe('vitals.regen', () => {
  it('given a hit, regenerates nothing for out_of_combat_s, then exact player HP and MP points', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, { vitals: { hp: 100, mp: 10 } });
    // Fresh spawn (CombatClock -Infinity): regenerates in the spawn tick already, 2 HP and 1 MP
    // per 100 ms tick.
    expect(sim.world.get(p, Health)?.hp).toBe(102);
    expect(sim.world.get(p, Mana)?.mp).toBe(11);
    applyDamage(contextOf(sim), p, 2, null); // in combat now
    runTicks(sim, 79);
    expect(sim.world.get(p, Health)?.hp).toBe(100);
    expect(sim.world.get(p, Mana)?.mp).toBe(11);
    sim.step(); // 8000 ms after the hit
    expect(sim.world.get(p, Health)?.hp).toBe(102);
    expect(sim.world.get(p, Mana)?.mp).toBe(12);
    runTicks(sim, 10);
    expect(sim.world.get(p, Health)?.hp).toBe(122);
  });

  it('given a monster, uses mob_hp_pct_per_s with a fractional carry and stops at maxHp', () => {
    const sim = newSim();
    const mob = placeMob(sim, 30, 30, 50);
    sim.world.add(mob, Health, { hp: 45, maxHp: 50 });
    // 0.1 * 50 HP/s = 0.5 HP per tick: +1 every second tick
    sim.step();
    expect(sim.world.get(mob, Health)?.hp).toBe(45);
    sim.step();
    expect(sim.world.get(mob, Health)?.hp).toBe(46);
    runTicks(sim, 20);
    expect(sim.world.get(mob, Health)).toEqual({ hp: 50, maxHp: 50 });
  });

  it('a miss (markInCombat) also delays regeneration; dead entities never regenerate', () => {
    const sim = newSim();
    const mob = placeMob(sim, 30, 30, 50);
    sim.world.add(mob, Health, { hp: 45, maxHp: 50 });
    markInCombat(contextOf(sim), mob);
    runTicks(sim, 79);
    expect(sim.world.get(mob, Health)?.hp).toBe(45);
    const other = placeMob(sim, 40, 40, 50);
    applyDamage(contextOf(sim), other, 50, null);
    runTicks(sim, 100);
    expect(sim.world.get(other, Health)?.hp).toBe(0);
  });
});

describe('vitals.regen with RegenFactor (M4.8)', () => {
  it('multiplies player HP and MP regeneration by the factor (exact with the carry)', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, { vitals: { hp: 100, mp: 10 } });
    expect(sim.world.get(p, Health)?.hp).toBe(102);
    expect(setRegenFactor(contextOf(sim), p, 3)).toBe(true);
    runTicks(sim, 10);
    expect(sim.world.get(p, Health)?.hp).toBe(162);
    expect(sim.world.get(p, Mana)?.mp).toBe(41);
    // A fractional factor accumulates in RegenCarry: 1.5 × 2 HP = 3 HP, 1.5 × 1 MP = 1.5 MP per tick.
    expect(setRegenFactor(contextOf(sim), p, 1.5)).toBe(true);
    runTicks(sim, 2);
    expect(sim.world.get(p, Health)?.hp).toBe(168);
    expect(sim.world.get(p, Mana)?.mp).toBe(44);
    expect(setRegenFactor(contextOf(sim), p, 1)).toBe(true);
    runTicks(sim, 10);
    expect(sim.world.get(p, Health)?.hp).toBe(188);
    expect(sim.world.get(p, Mana)?.mp).toBe(54);
  });

  it('never regenerates in combat or dead, whatever the factor; stops at the maximum', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, { vitals: { hp: 990, mp: 499 } });
    setRegenFactor(contextOf(sim), p, 10);
    applyDamage(contextOf(sim), p, 10, null);
    runTicks(sim, 79);
    expect(sim.world.get(p, Health)?.hp).toBe(982);
    sim.step();
    runTicks(sim, 5);
    expect(sim.world.get(p, Health)).toEqual({ hp: 1000, maxHp: 1000 });
    expect(sim.world.get(p, Mana)).toEqual({ mp: 500, maxMp: 500 });
    const mob = placeMob(sim, 30, 30, 50);
    sim.world.add(mob, Health, { hp: 45, maxHp: 50 });
    setRegenFactor(contextOf(sim), mob, 2); // mobs use the factor too when someone sets it
    sim.step();
    expect(sim.world.get(mob, Health)?.hp).toBe(46);
    applyDamage(contextOf(sim), p, 5000, null);
    runTicks(sim, 100);
    expect(sim.world.get(p, Health)?.hp).toBe(0);
  });

  it('setRegenFactor: 1 removes the component, out of range or non-finite is refused, unknown false', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const ctx = contextOf(sim);
    expect(regenFactorOf(sim.world, p)).toBe(1);
    expect(setRegenFactor(ctx, p, REGEN_FACTOR_RANGE.max)).toBe(true);
    expect(sim.world.get(p, RegenFactor)).toEqual({ factor: 10 });
    expect(regenFactorOf(sim.world, p)).toBe(10);
    for (const bad of [0, 0.5, 10.5, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(setRegenFactor(ctx, p, bad)).toBe(false);
    }
    expect(regenFactorOf(sim.world, p)).toBe(10);
    expect(setRegenFactor(ctx, p, REGEN_FACTOR_RANGE.min)).toBe(true);
    expect(sim.world.has(p, RegenFactor)).toBe(false);
    expect(regenFactorOf(sim.world, p)).toBe(1);
    expect(setRegenFactor(ctx, 9999, 3)).toBe(false);
    expect(regenFactorOf(sim.world, 9999)).toBe(1);
    const bare = sim.world.createEntity(); // no Health
    expect(setRegenFactor(ctx, bare, 3)).toBe(false);
    expect(sim.world.has(bare, RegenFactor)).toBe(false);
  });
});

describe('vitals.respawn', () => {
  it('rejects a missing actor, a bad payload and a living actor in this order', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const bare = sim.world.createEntity();
    sim.enqueue(respawnCmd(null, { x: 1 }));
    sim.enqueue(respawnCmd(bare));
    sim.enqueue(respawnCmd(999));
    sim.enqueue(respawnCmd(p, { x: 1 }));
    sim.enqueue(respawnCmd(p, null));
    sim.enqueue(respawnCmd(p));
    expect(sim.step().commands.map((c) => c.result)).toEqual([
      { ok: false, reason: VITALS_ERRORS.invalid_actor },
      { ok: false, reason: VITALS_ERRORS.invalid_actor },
      { ok: false, reason: VITALS_ERRORS.invalid_actor },
      { ok: false, reason: VITALS_ERRORS.invalid_payload },
      { ok: false, reason: VITALS_ERRORS.invalid_payload },
      { ok: false, reason: VITALS_ERRORS.not_dead },
    ]);
  });

  it('given a dead player, respawns at the zone spawn point with full HP/MP and can walk again', () => {
    const sim = newSim();
    const p = spawnPlayer(sim, { vitals: { hp: 300, mp: 20 } });
    const mob = placeMob(sim, 12, 20);
    applyDamage(contextOf(sim), p, 5000, mob);
    sim.step();
    sim.enqueue(respawnCmd(p));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(eventLog([report])).toEqual([
      { type: 'vitals.respawned', payload: { entity: p, x: 50, z: 50, heading: 0 } },
    ]);
    expect(sim.world.get(p, Position)).toEqual({ x: 50, z: 50, heading: 0 });
    expect(sim.world.get(p, Health)).toEqual({ hp: 1000, maxHp: 1000 });
    expect(sim.world.get(p, Mana)).toEqual({ mp: 500, maxMp: 500 });
    expect(sim.world.has(p, Dead)).toBe(false);
    expect(sim.world.has(p, Immobile)).toBe(false);
    expect(sim.world.get(p, CombatClock)).toEqual({ lastMs: Number.NEGATIVE_INFINITY });
    expect(isAlive(sim.world, p)).toBe(true);
    sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: p, payload: { x: 60, z: 50 } });
    expect(sim.step().commands[0]?.result).toEqual({ ok: true });
  });
});

describe('vitals stats from level and attributes (M4)', () => {
  it('given saved level 3, derives max HP/MP from the level and keeps saved hp <= the new max', () => {
    const sim = newSim();
    const seen = captureEntered(sim);
    const e = spawnPlayer(sim, {
      progress: { level: 3, xp: 0, sp: 0 },
      vitals: { hp: 1010, mp: 505 },
    });
    // base 1000 + 2 * hp_per_level 10; base 500 + 2 * mp_per_level 5.
    expect(sim.world.get(e, Health)?.maxHp).toBe(1020);
    expect(sim.world.get(e, Mana)?.maxMp).toBe(510);
    expect(seen).toEqual({ hp: 1010, mp: 505 });
  });

  it('given a saved level above the cap, clamps it to balance.xp_curve.max_level', () => {
    const sim = newSim();
    const e = spawnPlayer(sim, { progress: { level: 99, xp: 0, sp: 0 } });
    // max_level 10 in test content: 1000 + 9 * 10.
    expect(sim.world.get(e, Health)).toEqual({ hp: 1090, maxHp: 1090 });
  });

  it('given attributes and growth, writes the derived CombatStats incl. critChance', () => {
    const cls = createTestClass({
      id: 'class.test_rogue',
      zoneId: ZONE.id,
      baseHp: 90,
      combat: { patk: 10, pdef: 10, atk_speed: 1, attack_range: 2 },
      growth: { patk: 2, pdef: 1 },
      attributes: { str: 20, dex: 30, con: 20 },
    });
    const sim = createTestSimulation({
      modules: MODULES,
      content: createTestContent({ zones: { [ZONE.id]: ZONE }, classes: { [cls.id]: cls } }),
    });
    const e = spawnPlayer(sim, { classId: cls.id, progress: { level: 2, xp: 0, sp: 0 } });
    // patk (10 + 2) * 1.2 = 14.4 -> 14; pdef (10 + 1) * 1.1 = 12.1 -> 12; atkSpeed 1 * 1.2;
    // crit 0.08 + 20 * 0.004 = 0.16; maxHp (90 + 10) * 1.15 = 115.
    expect(sim.world.get(e, CombatStats)).toEqual({
      patk: 14,
      pdef: 12,
      atkSpeed: 1.2,
      attackRange: 2,
      critChance: 0.16,
      matk: 0,
      mdef: 0,
    });
    expect(sim.world.get(e, Health)?.maxHp).toBe(115);
  });
});

describe('vitals.applyStats (M4)', () => {
  const STATS = {
    maxHp: 1200,
    maxMp: 600,
    patk: 30,
    pdef: 20,
    atkSpeed: 1.5,
    attackRange: 2.5,
    critChance: 0.2,
  };

  it('given refill, sets HP/MP to the new maxima and writes CombatStats', () => {
    const sim = newSim();
    const e = spawnPlayer(sim, { vitals: { hp: 300, mp: 100 } });
    applyStats(contextOf(sim), e, STATS, true);
    expect(sim.world.get(e, Health)).toEqual({ hp: 1200, maxHp: 1200 });
    expect(sim.world.get(e, Mana)).toEqual({ mp: 600, maxMp: 600 });
    expect(sim.world.get(e, CombatStats)).toEqual({
      patk: 30,
      pdef: 20,
      atkSpeed: 1.5,
      attackRange: 2.5,
      critChance: 0.2,
    });
  });

  it('without refill, keeps HP/MP but clamps them to lower maxima', () => {
    const sim = newSim();
    const e = spawnPlayer(sim, { vitals: { hp: 300, mp: 450 } });
    const ctx = contextOf(sim);
    const hp = sim.world.require(e, Health).hp;
    applyStats(ctx, e, STATS, false);
    expect(sim.world.get(e, Health)).toEqual({ hp, maxHp: 1200 });
    applyStats(ctx, e, { ...STATS, maxHp: 200, maxMp: 100 }, false);
    expect(sim.world.get(e, Health)).toEqual({ hp: 200, maxHp: 200 });
    expect(sim.world.get(e, Mana)).toEqual({ mp: 100, maxMp: 100 });
  });

  it('given a dead entity, stays at hp 0 even with refill', () => {
    const sim = newSim();
    const e = spawnPlayer(sim);
    const ctx = contextOf(sim);
    applyDamage(ctx, e, 5000, null);
    expect(sim.world.has(e, Dead)).toBe(true);
    applyStats(ctx, e, STATS, true);
    expect(sim.world.get(e, Health)).toEqual({ hp: 0, maxHp: 1200 });
    expect(isAlive(sim.world, e)).toBe(false);
  });

  it('given an entity without Health, does nothing', () => {
    const sim = newSim();
    const e = sim.world.createEntity();
    applyStats(contextOf(sim), e, STATS, true);
    expect(sim.world.has(e, Health)).toBe(false);
    expect(sim.world.has(e, CombatStats)).toBe(false);
  });
});

describe('M5: gear bonus and restoreVitals', () => {
  it('derives the spawn maxima with the equipped items of the spawn inventory', () => {
    const items = {
      'item.test_amulet': {
        id: 'item.test_amulet' as const,
        name_key: 'item.test_amulet.name',
        type: 'armor' as const,
        slot: 'chest' as const,
        grade: 'none' as const,
        rarity: 'common' as const,
        icon: 'chest_light' as const,
        req_level: 1,
        stats: { max_hp: 40, max_mp: 10, pdef: 3 },
        price: 1,
        stackable: false,
        enchantable: false,
      },
    };
    const sim = createTestSimulation({
      modules: MODULES,
      content: createTestContent({ ...content(), items }),
    });
    const a = spawnPlayer(sim, {
      inventory: {
        revision: 1,
        currency: 0,
        items: [
          { slot: 'equip:chest', instanceId: 'i-1', itemId: 'item.test_amulet', qty: 1 },
          { slot: 'bag:0', instanceId: 'i-2', itemId: 'item.test_amulet', qty: 1 },
        ],
      },
    });
    expect(sim.world.require(a, Health).maxHp).toBe(1040);
    expect(sim.world.require(a, Mana).maxMp).toBe(510);
    expect(sim.world.require(a, CombatStats).pdef).toBe(15);
    expect(gearBonusOfEntity(sim.world, a)).toMatchObject({ maxHp: 40, maxMp: 10, pdef: 3 });
    expect(sim.world.require(a, GearBonus).patk).toBe(0);
  });

  it('gearBonusOfEntity is zero without a bonus; setGearBonus needs Health', () => {
    const sim = newSim();
    const loose = sim.world.createEntity();
    expect(gearBonusOfEntity(sim.world, loose)).toEqual({
      patk: 0,
      pdef: 0,
      matk: 0,
      mdef: 0,
      atkSpeedPct: 0,
      maxHp: 0,
      maxMp: 0,
    });
    setGearBonus(sim.world, loose, { ...gearBonusOfEntity(sim.world, loose), patk: 3 });
    expect(sim.world.has(loose, GearBonus)).toBe(false);
  });

  it('restoreVitals adds up to the maxima (integers), never to the dead', () => {
    const sim = newSim();
    const a = spawnPlayer(sim);
    const ctx = contextOf(sim);
    applyDamage(ctx, a, 30, null);
    sim.world.add(a, Mana, { mp: 490, maxMp: 500 });
    expect(restoreVitals(ctx, a, { hp: 12.7, mp: 50 })).toEqual({ hp: 12, mp: 10 });
    expect(sim.world.require(a, Health).hp).toBe(982);
    expect(sim.world.require(a, Mana).mp).toBe(500);
    expect(restoreVitals(ctx, a, { hp: -5 })).toEqual({ hp: 0, mp: 0 });
    expect(restoreVitals(ctx, a, { hp: 1000 })).toEqual({ hp: 18, mp: 0 });
    applyDamage(ctx, a, 10_000, null);
    expect(restoreVitals(ctx, a, { hp: 100, mp: 100 })).toEqual({ hp: 0, mp: 0 });
    expect(sim.world.require(a, Health).hp).toBe(0);
    expect(restoreVitals(ctx, 9999, { hp: 1 })).toEqual({ hp: 0, mp: 0 });
  });
});

describe('vitals M7 additions (ADR 0031)', () => {
  it('setRegenFactor composes sources multiplicatively (rest × effects), clamped to the range', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const ctx = contextOf(sim);
    expect(setRegenFactor(ctx, p, 3)).toBe(true); // default source: rest
    expect(setRegenFactor(ctx, p, 1.5, 'effects')).toBe(true);
    expect(regenFactorOf(sim.world, p)).toBe(4.5);
    expect(setRegenFactor(ctx, p, 1)).toBe(true);
    expect(regenFactorOf(sim.world, p)).toBe(1.5);
    expect(setRegenFactor(ctx, p, 8)).toBe(true);
    expect(setRegenFactor(ctx, p, 3, 'effects')).toBe(true);
    expect(regenFactorOf(sim.world, p)).toBe(REGEN_FACTOR_RANGE.max);
    setRegenFactor(ctx, p, 1);
    setRegenFactor(ctx, p, 1, 'effects');
    expect(sim.world.has(p, RegenFactor)).toBe(false);
  });

  it('setStatModifiers + effectiveCombatStats: base stays, effective scales; neutral removes', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const ctx = contextOf(sim);
    const base = sim.world.require(p, CombatStats);
    expect(effectiveCombatStats(ctx, p)).toBe(base);
    setStatModifiers(ctx, p, { patk: 1.5, pdef: 0.5, matk: 2, mdef: 1, atkSpeed: 0.01 });
    expect(effectiveCombatStats(ctx, p)).toMatchObject({
      patk: 30,
      pdef: 6,
      matk: 0,
      mdef: 0,
      // floored at balance.stats.min_atk_speed
      atkSpeed: 0.1,
      attackRange: 2,
    });
    expect(sim.world.require(p, CombatStats)).toEqual(base);
    setStatModifiers(ctx, p, { patk: 1, pdef: 1, matk: 1, mdef: 1, atkSpeed: 1 });
    expect(sim.world.has(p, StatModifiers)).toBe(false);
    setStatModifiers(ctx, p, { patk: 2, pdef: 1, matk: 1, mdef: 1, atkSpeed: 1 });
    setStatModifiers(ctx, p, null);
    expect(sim.world.has(p, StatModifiers)).toBe(false);
    expect(effectiveCombatStats(ctx, 9999)).toBeUndefined();
  });

  it('applyHeal restores up to maxHp, emits vitals.healed only when something was restored', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const ctx = contextOf(sim);
    expect(applyHeal(ctx, p, 50, null)).toBe(0);
    applyDamage(ctx, p, 30, null);
    expect(applyHeal(ctx, p, 12.7, p)).toBe(12);
    expect(applyHeal(ctx, p, 100, p)).toBe(18);
    expect(sim.world.require(p, Health).hp).toBe(1000);
    const healed = eventLog([sim.step()]).filter((e) => e.type === 'vitals.healed');
    expect(healed.map((e) => e.payload)).toEqual([
      { entity: p, source: p, amount: 12, hp: 982, maxHp: 1000 },
      { entity: p, source: p, amount: 18, hp: 1000, maxHp: 1000 },
    ]);
    applyDamage(ctx, p, 100_000, null);
    expect(applyHeal(ctx, p, 10, null)).toBe(0);
  });

  it('spendMana spends whole points only when enough MP is left', () => {
    const sim = newSim();
    const p = spawnPlayer(sim);
    const ctx = contextOf(sim);
    expect(spendMana(ctx, p, 0)).toBe(true);
    expect(spendMana(ctx, p, 100.9)).toBe(true);
    expect(sim.world.require(p, Mana).mp).toBe(400);
    expect(spendMana(ctx, p, 401)).toBe(false);
    expect(sim.world.require(p, Mana).mp).toBe(400);
    expect(spendMana(ctx, 9999, 1)).toBe(false);
  });
});
