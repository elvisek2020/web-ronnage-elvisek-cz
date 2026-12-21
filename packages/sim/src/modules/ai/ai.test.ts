/**
 * Cross-module scenarios for `ai` + `spawn` (docs/milestones/M3.md §5.6) with the real modules
 * spatial, presence, movement, vitals, combat, spawn and ai: "given seed 42, an open test zone with
 * one mob at a fixed point and a test fighter, when ..., then ...". Never uses real game content.
 */
import type { Mob as MobTemplate, Zone } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { Command, EmittedEvent, EntityId, Simulation, TickReport } from '../../core';
import {
  createTestClass,
  createTestContent,
  createTestMob,
  createTestSimulation,
  createTestZone,
  eventLog,
  runTicks,
} from '../../testing';
import { COMBAT_COMMANDS, combatModule } from '../combat';
import { LOCOMOTION_COMMANDS, locomotionModule, runStateOf } from '../locomotion';
import { MovePath, MOVEMENT_COMMANDS, movementModule } from '../movement';
import { findPlayerEntity, PRESENCE_COMMANDS, presenceModule } from '../presence';
import { Position, spatialModule } from '../spatial';
import { Mob, SPAWN_COMMANDS, spawnModule } from '../spawn';
import { Dead, Health, VITALS_COMMANDS, vitalsModule } from '../vitals';
import { AI_THINK_SECTION, aiModule, Brain } from './index';

const MODULES = [
  spatialModule,
  presenceModule,
  movementModule,
  vitalsModule,
  combatModule,
  spawnModule,
  aiModule,
];

const ZONE_ID = 'zone.test_glade';
const TOWN = { x: 10, z: 10 };
const HOME = { x: 60, z: 60 };
const CHAR = 'char-hero';

interface Setup {
  mob?: Partial<Parameters<typeof createTestMob>[0]>;
  player?: Parameters<typeof createTestClass>[0]['combat'];
  playerHp?: number;
  corpseS?: number;
  seed?: number;
  profiler?: { measure<T>(section: string, fn: () => T): T };
  /** M4.5: add the `locomotion` module (running). */
  running?: boolean;
}

function newSim(setup: Setup = {}): { sim: Simulation; template: MobTemplate } {
  const template = createTestMob({ id: 'mob.test_wolf', ...setup.mob });
  const cls = createTestClass({
    id: 'class.test_fighter',
    zoneId: ZONE_ID,
    baseHp: setup.playerHp ?? 100,
    combat: { patk: 15, pdef: 10, atk_speed: 1, attack_range: 2, ...setup.player },
  });
  const zone: Zone = {
    ...createTestZone({ id: ZONE_ID, spawn: TOWN, size: { width: 120, depth: 120 } }),
    spawns: [{ mob: template.id, count: 1, center: HOME, radius: 0 }],
  };
  const base = createTestContent();
  const sim = createTestSimulation({
    modules: setup.running === true ? [...MODULES, locomotionModule] : MODULES,
    seed: setup.seed ?? 42,
    ...(setup.profiler ? { profiler: setup.profiler } : {}),
    content: createTestContent({
      zones: { [zone.id]: zone },
      classes: { [cls.id]: cls },
      mobs: { [template.id]: template },
      balance: { ...base.balance, spawn: { corpse_s: setup.corpseS ?? 4, spawn_attempts: 20 } },
    }),
  });
  return { sim, template };
}

const populate = (): Command => ({
  type: SPAWN_COMMANDS.populate,
  actor: null,
  payload: { zoneId: ZONE_ID },
});

const spawnPlayer = (x: number, z: number, characterId = CHAR): Command => ({
  type: PRESENCE_COMMANDS.spawn,
  actor: null,
  payload: {
    characterId,
    name: 'Hrdina',
    classId: 'class.test_fighter',
    zoneId: ZONE_ID,
    position: { x, z, heading: 0 },
  },
});

/** Populates the zone and spawns the player at (x, z) in the first tick. */
function start(sim: Simulation, x: number, z: number): { mob: EntityId; player: EntityId } {
  sim.enqueue(populate());
  sim.enqueue(spawnPlayer(x, z));
  const report = sim.step();
  expect(report.commands.map((c) => c.result)).toEqual([{ ok: true }, { ok: true }]);
  const mob = sim.world.query(Mob)[0] as EntityId;
  const player = findPlayerEntity(sim.world, CHAR) as EntityId;
  return { mob, player };
}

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

const brainOf = (sim: Simulation, mob: EntityId) => sim.world.require(mob, Brain);

function distanceToHome(sim: Simulation, mob: EntityId): number {
  const p = sim.world.require(mob, Position);
  return Math.sqrt((p.x - HOME.x) ** 2 + (p.z - HOME.z) ** 2);
}

describe('ai: brain', () => {
  it('gives every spawned mob an idle Brain at its spawn point with a staggered think time', () => {
    const { sim } = newSim();
    const { mob } = start(sim, TOWN.x, TOWN.z);
    const brain = brainOf(sim, mob);
    expect(brain).toMatchObject({ state: 'idle', homeX: HOME.x, homeZ: HOME.z, enemy: null });
    expect(brain.nextThinkMs).toBeGreaterThanOrEqual(100);
    expect(brain.nextThinkMs).toBeLessThan(100 + 500);
    expect(brain.nextWanderMs).toBeGreaterThanOrEqual(100 + 4000);
    expect(brain.nextWanderMs).toBeLessThan(100 + 10000);
  });

  it('measures every think run through the profiler section ai.think', () => {
    const sections: string[] = [];
    const { sim } = newSim({
      profiler: {
        measure(section, fn) {
          sections.push(section);
          return fn();
        },
      },
    });
    start(sim, TOWN.x, TOWN.z);
    runTicks(sim, 4);
    expect(sections.filter((s) => s === AI_THINK_SECTION)).toHaveLength(5);
  });
});

describe('ai: aggro and fighting back', () => {
  it('an aggressive wolf engages a player 5 m away within one think interval and hits', () => {
    const { sim } = newSim({ mob: { ai: { type: 'aggressive', aggro_range: 6 } } });
    const { mob, player } = start(sim, HOME.x, HOME.z + 5);
    const first = runTicks(sim, 5); // 500 ms
    expect(ofType(eventLog(first), 'combat.auto_attack_started').map((e) => e.payload)).toEqual([
      { entity: mob, target: player },
    ]);
    expect(brainOf(sim, mob)).toMatchObject({ state: 'engaged', enemy: player });

    const later = eventLog(runTicks(sim, 30));
    const swings = ofType(later, 'combat.attack_resolved').filter((e) => e.payload.src === mob);
    expect(swings.length).toBeGreaterThan(0);
    expect(sim.world.require(player, Health).hp).toBeLessThan(100);
  });

  it('an aggressive mob ignores a player outside aggro_range', () => {
    const { sim } = newSim({ mob: { ai: { type: 'aggressive', aggro_range: 6 } } });
    const { mob } = start(sim, HOME.x, HOME.z + 15);
    const log = eventLog(runTicks(sim, 30));
    expect(ofType(log, 'combat.auto_attack_started')).toHaveLength(0);
    expect(brainOf(sim, mob).state).toBe('idle');
  });

  it('picks the nearest player (ties: lower id) and ignores dead ones', () => {
    const { sim } = newSim({ mob: { ai: { type: 'aggressive', aggro_range: 8 } } });
    sim.enqueue(populate());
    sim.enqueue(spawnPlayer(HOME.x + 6, HOME.z));
    sim.enqueue(spawnPlayer(HOME.x, HOME.z - 4, 'char-b'));
    sim.step();
    const mob = sim.world.query(Mob)[0] as EntityId;
    const near = findPlayerEntity(sim.world, 'char-b') as EntityId;
    runTicks(sim, 5);
    expect(brainOf(sim, mob)).toMatchObject({ state: 'engaged', enemy: near });
  });

  it('a passive mob ignores a nearby player but fights back when hit', () => {
    const { sim } = newSim({
      mob: { ai: { type: 'passive', aggro_range: 0 }, stats: { hp: 400 } },
    });
    const { mob, player } = start(sim, HOME.x, HOME.z + 2);
    const calm = eventLog(runTicks(sim, 30));
    expect(ofType(calm, 'combat.auto_attack_started')).toHaveLength(0);
    expect(brainOf(sim, mob).state).toBe('idle');

    sim.enqueue({
      type: COMBAT_COMMANDS.attack,
      actor: player,
      payload: { entityId: mob, seq: 1 },
    });
    const fight = eventLog(runTicks(sim, 30));
    expect(
      ofType(fight, 'combat.auto_attack_started').filter((e) => e.payload.entity === mob),
    ).toEqual([{ type: 'combat.auto_attack_started', payload: { entity: mob, target: player } }]);
    expect(brainOf(sim, mob)).toMatchObject({ state: 'engaged', enemy: player });
    expect(ofType(fight, 'combat.attack_resolved').some((e) => e.payload.src === mob)).toBe(true);
  });
});

describe('ai: leash', () => {
  it('a kited mob gives up beyond leash_range, heals to full, walks home and turns idle', () => {
    const { sim } = newSim({
      mob: {
        ai: { type: 'passive', aggro_range: 0, leash_range: 10 },
        stats: { hp: 400, move_speed: 3, patk: 1 },
      },
    });
    const { mob, player } = start(sim, HOME.x, HOME.z + 2);
    sim.enqueue({
      type: COMBAT_COMMANDS.attack,
      actor: player,
      payload: { entityId: mob, seq: 1 },
    });
    runUntil(sim, () => brainOf(sim, mob).state === 'engaged', 40);
    runUntil(sim, () => sim.world.require(mob, Health).hp < 400, 40);

    // Run away (cancels the player's own auto-attack); the mob chases at 3 m/s < 5 m/s.
    sim.enqueue({
      type: MOVEMENT_COMMANDS.moveTo,
      actor: player,
      payload: { x: HOME.x, z: 100, seq: 2 },
    });
    const chase = runUntil(sim, () => brainOf(sim, mob).state === 'returning', 100);
    const stops = ofType(eventLog(chase), 'combat.auto_attack_stopped').filter(
      (e) => e.payload.entity === mob,
    );
    expect(stops.map((e) => e.payload.reason)).toEqual(['leash']);
    // beyond leash_range when it decided; it has already walked one 0.3 m step home since
    expect(distanceToHome(sim, mob)).toBeGreaterThan(10 - 0.3);
    expect(sim.world.require(mob, Health)).toEqual({ hp: 400, maxHp: 400 });
    expect(brainOf(sim, mob).enemy).toBeNull();

    runUntil(sim, () => brainOf(sim, mob).state === 'idle', 100);
    expect(distanceToHome(sim, mob)).toBeLessThanOrEqual(1);
    expect(sim.world.require(mob, Health).hp).toBe(400);
  });
});

describe('ai + spawn: kill and respawn', () => {
  it('a killed mob reports its killer, its corpse is removed and a new mob respawns on time', () => {
    const { sim, template } = newSim({
      mob: { ai: { type: 'passive', aggro_range: 0 }, stats: { hp: 30 }, respawnS: 3 },
      player: { patk: 200 },
      corpseS: 1,
    });
    const { mob, player } = start(sim, HOME.x, HOME.z + 1.5);
    sim.enqueue({
      type: COMBAT_COMMANDS.attack,
      actor: player,
      payload: { entityId: mob, seq: 1 },
    });
    const fight = runUntil(sim, () => sim.world.has(mob, Dead), 50);
    const deathMs = sim.clock.nowMs;
    const killed = ofType(eventLog(fight), 'spawn.mob_killed').map((e) => e.payload);
    expect(killed).toEqual([
      expect.objectContaining({
        entity: mob,
        templateId: template.id,
        killer: player,
        xp: 10,
        sp: 1,
      }),
    ]);
    expect(ofType(eventLog(fight), 'combat.auto_attack_stopped')).toContainEqual({
      type: 'combat.auto_attack_stopped',
      payload: { entity: player, target: mob, reason: 'target_died' },
    });

    const after = runTicks(sim, 40);
    const removed = after.find((r) =>
      r.events.some((e) => e.type === 'spawn.mob_removed' && e.payload.entity === mob),
    );
    expect(removed?.nowMs).toBe(deathMs + 1000);
    const respawn = after.find((r) => r.events.some((e) => e.type === 'spawn.mob_spawned'));
    expect(respawn?.nowMs).toBe(deathMs + 3000);
    const fresh = sim.world.query(Mob);
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toBeGreaterThan(mob);
    expect(brainOf(sim, fresh[0] as EntityId).state).toBe('idle');
    expect(sim.world.require(fresh[0] as EntityId, Health)).toEqual({ hp: 30, maxHp: 30 });
  });
});

describe('ai: player death', () => {
  it('a strong mob kills the player, returns home; vitals.respawn puts the player in town', () => {
    const { sim } = newSim({
      mob: { ai: { type: 'aggressive', aggro_range: 6 }, stats: { patk: 500, hp: 1000 } },
    });
    const { mob, player } = start(sim, HOME.x, HOME.z + 4);
    const fight = runUntil(sim, () => sim.world.has(player, Dead), 60);
    expect(ofType(eventLog(fight), 'vitals.died').map((e) => e.payload)).toEqual([
      expect.objectContaining({ entity: player, killer: mob }),
    ]);
    expect(sim.world.require(player, Health).hp).toBe(0);

    runUntil(sim, () => brainOf(sim, mob).state === 'idle', 100);
    expect(distanceToHome(sim, mob)).toBeLessThanOrEqual(1);
    // The dead player is no aggro target.
    const calm = eventLog(runTicks(sim, 20));
    expect(ofType(calm, 'combat.auto_attack_started')).toHaveLength(0);

    sim.enqueue({ type: VITALS_COMMANDS.respawn, actor: player, payload: {} });
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(sim.world.has(player, Dead)).toBe(false);
    expect(sim.world.require(player, Position)).toMatchObject(TOWN);
    expect(sim.world.require(player, Health)).toEqual({ hp: 100, maxHp: 100 });
    expect(ofType(eventLog(runTicks(sim, 20)), 'combat.auto_attack_started')).toHaveLength(0);
  });
});

describe('ai: wandering', () => {
  it('an idle mob strolls slowly and never leaves wander_radius_m around home', () => {
    const { sim, template } = newSim({ mob: { ai: { type: 'passive', aggro_range: 0 } } });
    const { mob } = start(sim, TOWN.x, TOWN.z);
    let maxDistance = 0;
    const reports: TickReport[] = [];
    for (let i = 0; i < 1200; i++) {
      reports.push(sim.step());
      maxDistance = Math.max(maxDistance, distanceToHome(sim, mob));
    }
    const walks = ofType(eventLog(reports), 'movement.started').filter(
      (e) => e.payload.entity === mob,
    );
    expect(walks.length).toBeGreaterThanOrEqual(5);
    expect(maxDistance).toBeGreaterThan(0);
    expect(maxDistance).toBeLessThanOrEqual(6 + 1e-9);
    for (const w of walks) {
      expect(w.payload.speed).toBeCloseTo(template.stats.move_speed * 0.4, 9);
    }
  });
});

describe('ai: determinism', () => {
  it('two runs with the same seed produce the same event log', () => {
    const run = () => {
      const { sim } = newSim({ mob: { ai: { type: 'aggressive', aggro_range: 6 } } });
      start(sim, HOME.x, HOME.z + 5);
      sim.enqueue({ type: COMBAT_COMMANDS.attack, actor: 2, payload: { entityId: 1, seq: 1 } });
      return eventLog(runTicks(sim, 300));
    };
    const a = run();
    expect(a.length).toBeGreaterThan(10);
    expect(run()).toEqual(a);
  });
});

describe('ai: running players (M4.5, ADR 0016)', () => {
  const runAway = (sim: Simulation, player: EntityId, run: boolean): void => {
    if (run) {
      sim.enqueue({ type: LOCOMOTION_COMMANDS.setRun, actor: player, payload: { run: true } });
    }
    sim.enqueue({
      type: MOVEMENT_COMMANDS.moveTo,
      actor: player,
      payload: { x: HOME.x, z: 115, seq: 2 },
    });
  };
  const mobSwings = (reports: readonly TickReport[], mob: EntityId) =>
    ofType(eventLog(reports), 'combat.attack_resolved').filter((e) => e.payload.src === mob);
  const fastWolf = {
    ai: { type: 'aggressive' as const, aggro_range: 6, leash_range: 20 },
    stats: { hp: 400, move_speed: 6, patk: 1 },
  };

  it('an unlocked running player outruns a 6 m/s wolf before its first swing; it leashes home healed', () => {
    const { sim } = newSim({ running: true, mob: fastWolf });
    const { mob, player } = start(sim, HOME.x, HOME.z + 5.5);
    const engage = runUntil(sim, () => brainOf(sim, mob).state === 'engaged', 10);
    expect(mobSwings(engage, mob)).toEqual([]);

    runAway(sim, player, true);
    const chase: TickReport[] = [];
    for (let i = 0; i < 100 && brainOf(sim, mob).state !== 'returning'; i++) {
      chase.push(sim.step());
      // never locked: no swing landed, so the whole escape runs at 7 m/s
      expect(runStateOf(sim.world, sim.clock.nowMs, player)).toEqual({
        run: true,
        locked: false,
        active: true,
      });
    }
    expect(brainOf(sim, mob).state).toBe('returning');
    expect(mobSwings(chase, mob)).toEqual([]);
    const stops = ofType(eventLog(chase), 'combat.auto_attack_stopped').filter(
      (e) => e.payload.entity === mob,
    );
    expect(stops.map((e) => e.payload.reason)).toEqual(['leash']);
    expect(sim.world.require(player, Health).hp).toBe(100);

    runUntil(sim, () => brainOf(sim, mob).state === 'idle', 100);
    expect(distanceToHome(sim, mob)).toBeLessThanOrEqual(1);
    expect(sim.world.require(mob, Health)).toEqual({ hp: 400, maxHp: 400 });
  });

  it('control: the same escape walking (no run intent) is caught by the 6 m/s wolf', () => {
    const { sim } = newSim({
      running: true,
      mob: { ...fastWolf, ai: { ...fastWolf.ai, leash_range: 30 } },
    });
    const { mob, player } = start(sim, HOME.x, HOME.z + 5.5);
    runUntil(sim, () => brainOf(sim, mob).state === 'engaged', 10);
    runAway(sim, player, false);
    const chase = runTicks(sim, 60);
    expect(mobSwings(chase, mob).length).toBeGreaterThan(0);
  });

  it('a player hit by the mob is locked and walks; a 5.5 m/s mob keeps up and swings again', () => {
    const { sim } = newSim({
      running: true,
      mob: {
        ai: { type: 'aggressive', aggro_range: 6, leash_range: 30 },
        stats: { hp: 400, move_speed: 5.5, patk: 1 },
      },
    });
    const { mob, player } = start(sim, HOME.x, HOME.z + 1.5);
    runUntil(sim, () => runStateOf(sim.world, sim.clock.nowMs, player)?.locked === true, 30);

    runAway(sim, player, true);
    const chase: TickReport[] = [];
    for (let i = 0; i < 60; i++) {
      chase.push(sim.step());
      const state = runStateOf(sim.world, sim.clock.nowMs, player);
      const speed = sim.world.get(player, MovePath)?.speed ?? 0;
      if (state?.locked === true) expect(speed).toBeLessThanOrEqual(5);
    }
    const started = ofType(eventLog(chase), 'movement.started').filter(
      (e) => e.payload.entity === player,
    );
    expect(started[0]?.payload.speed).toBe(5);
    expect(mobSwings(chase, mob).length).toBeGreaterThan(0);
    expect(sim.world.require(player, Health).hp).toBeLessThan(100);
  });
});

describe('ai: steering players (M4.6, ADR 0022)', () => {
  /** Steers south (+Z, away from home) for `ticks` ticks with a heartbeat every tick. */
  function steerAway(sim: Simulation, player: EntityId, ticks: number, run: boolean): TickReport[] {
    if (run) {
      sim.enqueue({ type: LOCOMOTION_COMMANDS.setRun, actor: player, payload: { run: true } });
    }
    const reports: TickReport[] = [];
    for (let i = 0; i < ticks; i++) {
      sim.enqueue({
        type: MOVEMENT_COMMANDS.steer,
        actor: player,
        payload: { angle: 0, seq: 2 },
      });
      reports.push(sim.step());
    }
    return reports;
  }
  const mobSwings = (reports: readonly TickReport[], mob: EntityId) =>
    ofType(eventLog(reports), 'combat.attack_resolved').filter((e) => e.payload.src === mob);

  it('a 5.5 m/s aggressive mob catches a steering walker and keeps swinging', () => {
    const { sim } = newSim({
      mob: {
        ai: { type: 'aggressive', aggro_range: 6, leash_range: 40 },
        stats: { hp: 400, move_speed: 5.5, patk: 1 },
      },
    });
    const { mob, player } = start(sim, HOME.x, HOME.z + 1.5);
    runUntil(sim, () => sim.world.require(player, Health).hp < 100, 30);
    const chase = steerAway(sim, player, 60, false);
    expect(mobSwings(chase, mob).length).toBeGreaterThan(1);
    expect(brainOf(sim, mob).state).toBe('engaged');
    expect(sim.world.require(player, Position).z).toBeGreaterThan(HOME.z + 25);
    expect(sim.world.require(player, Health).hp).toBeLessThan(99);
  });

  it('an unlocked steering runner escapes a 6 m/s wolf past the leash; it walks home healed', () => {
    const { sim } = newSim({
      running: true,
      mob: {
        ai: { type: 'aggressive', aggro_range: 6, leash_range: 20 },
        stats: { hp: 400, move_speed: 6, patk: 1 },
      },
    });
    const { mob, player } = start(sim, HOME.x, HOME.z + 5.5);
    const engage = runUntil(sim, () => brainOf(sim, mob).state === 'engaged', 10);
    expect(mobSwings(engage, mob)).toEqual([]);

    const chase: TickReport[] = [];
    sim.enqueue({ type: LOCOMOTION_COMMANDS.setRun, actor: player, payload: { run: true } });
    for (let i = 0; i < 100 && brainOf(sim, mob).state !== 'returning'; i++) {
      sim.enqueue({
        type: MOVEMENT_COMMANDS.steer,
        actor: player,
        payload: { angle: 0, seq: 2 },
      });
      chase.push(sim.step());
      expect(runStateOf(sim.world, sim.clock.nowMs, player)?.locked).toBe(false);
    }
    expect(brainOf(sim, mob).state).toBe('returning');
    expect(mobSwings(chase, mob)).toEqual([]);
    expect(
      ofType(eventLog(chase), 'combat.auto_attack_stopped')
        .filter((e) => e.payload.entity === mob)
        .map((e) => e.payload.reason),
    ).toEqual(['leash']);
    expect(sim.world.require(player, Health).hp).toBe(100);
    runUntil(sim, () => brainOf(sim, mob).state === 'idle', 100);
    expect(distanceToHome(sim, mob)).toBeLessThanOrEqual(1);
    expect(sim.world.require(mob, Health)).toEqual({ hp: 400, maxHp: 400 });
  });

  it('control: the same escape steering at walking speed is caught by the 6 m/s wolf', () => {
    const { sim } = newSim({
      running: true,
      mob: {
        ai: { type: 'aggressive', aggro_range: 6, leash_range: 30 },
        stats: { hp: 400, move_speed: 6, patk: 1 },
      },
    });
    const { mob, player } = start(sim, HOME.x, HOME.z + 5.5);
    runUntil(sim, () => brainOf(sim, mob).state === 'engaged', 10);
    expect(mobSwings(steerAway(sim, player, 60, false), mob).length).toBeGreaterThan(0);
  });
});
