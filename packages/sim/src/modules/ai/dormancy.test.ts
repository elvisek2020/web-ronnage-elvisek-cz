/**
 * M6.2 (docs/milestones/M6.2.md §7.2): mob dormancy (`balance.ai.dormancy`). "Given seed 42, a
 * 400 m open test zone with one mob far from town and a test fighter, when ..., then ...". Never
 * uses real game content.
 */
import type { Zone } from '@ronnage/content-schema';
import { describe, expect, it, vi } from 'vitest';
import type { Command, EntityId, Simulation } from '../../core';
import {
  contextOf,
  createTestClass,
  createTestContent,
  createTestMob,
  createTestSimulation,
  createTestZone,
  eventLog,
  runTicks,
} from '../../testing';
import { branchesModule } from '../branches';
import { autoAttackTargetOf, combatModule } from '../combat';
import { effectsModule } from '../effects';
import { isMoving, movementModule } from '../movement';
import { partyModule } from '../party';
import { findPlayerEntity, PRESENCE_COMMANDS, presenceModule } from '../presence';
import { progressionModule } from '../progression';
import { gmModule } from '../gm';
import { hazardsModule } from '../hazards';
import { marksModule } from '../marks';
import { skillsModule } from '../skills';
import { Position, spatialModule } from '../spatial';
import { Mob, SPAWN_COMMANDS, spawnModule } from '../spawn';
import { applyDamage, vitalsModule } from '../vitals';
import { aiModule, Brain, dormantMobCount, isDormant, setMarchGoal } from './index';
import { lampsModule } from '../lamps';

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
  gmModule,
  hazardsModule,
  marksModule,
  lampsModule,
  aiModule,
];

const ZONE_ID = 'zone.test_wilds';
const TOWN = { x: 20, z: 20 };
const HOME = { x: 300, z: 300 };
const CHAR = 'char-hero';
const DORMANCY = { radius_m: 64, think_interval_ms: 2000 };

function newSim(options: { dormancy?: boolean; aggroRange?: number } = {}): Simulation {
  const template = createTestMob({
    id: 'mob.test_wolf',
    ai: { type: 'aggressive', aggro_range: options.aggroRange ?? 6, leash_range: 30 },
  });
  const cls = createTestClass({ id: 'class.test_fighter', zoneId: ZONE_ID, baseHp: 500 });
  const zone: Zone = {
    ...createTestZone({ id: ZONE_ID, spawn: TOWN, size: { width: 400, depth: 400 } }),
    spawns: [{ mob: template.id, count: 1, center: HOME, radius: 0 }],
  };
  const base = createTestContent();
  return createTestSimulation({
    modules: MODULES,
    content: createTestContent({
      zones: { [zone.id]: zone },
      classes: { [cls.id]: cls },
      mobs: { [template.id]: template },
      balance: {
        ...base.balance,
        ai: { ...base.balance.ai, ...(options.dormancy === false ? {} : { dormancy: DORMANCY }) },
      },
    }),
  });
}

const populate: Command = {
  type: SPAWN_COMMANDS.populate,
  actor: null,
  payload: { zoneId: ZONE_ID },
};

const spawnPlayer = (x: number, z: number): Command => ({
  type: PRESENCE_COMMANDS.spawn,
  actor: null,
  payload: {
    characterId: CHAR,
    name: 'Hrdina',
    classId: 'class.test_fighter',
    zoneId: ZONE_ID,
    position: { x, z, heading: 0 },
  },
});

function start(sim: Simulation, player?: { x: number; z: number }): EntityId {
  sim.enqueue(populate);
  if (player) sim.enqueue(spawnPlayer(player.x, player.z));
  sim.step();
  return sim.world.query(Mob)[0] as EntityId;
}

/** Counts every draw of the simulation's rng from now on. */
function countDraws(sim: Simulation): () => number {
  const spies = (['next', 'int', 'float', 'chance', 'pick', 'weightedIndex'] as const).map(
    (method) => vi.spyOn(sim.rng, method),
  );
  return () => spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
}

describe('ai: dormancy (M6.2 §7.2)', () => {
  it('a mob with no player near skips its decisions: no rng draw, no stroll, thinks every 2 s', () => {
    const sim = newSim();
    const mob = start(sim, TOWN);
    const draws = countDraws(sim);
    const reports = runTicks(sim, 120); // 12 s: an awake mob would have strolled at least once
    expect(draws()).toBe(0);
    expect(eventLog(reports).filter((e) => e.type === 'movement.started')).toEqual([]);
    expect(isDormant(sim.world, mob)).toBe(true);
    expect(dormantMobCount(sim.world)).toBe(1);
    const brain = sim.world.require(mob, Brain);
    expect(brain.state).toBe('idle');
    expect(brain.nextThinkMs - sim.clock.nowMs).toBeGreaterThan(0);
    expect(brain.nextThinkMs - sim.clock.nowMs).toBeLessThanOrEqual(DORMANCY.think_interval_ms);
  });

  it('control: without balance.ai.dormancy the same mob strolls (behaviour as before M6.2)', () => {
    const sim = newSim({ dormancy: false });
    const mob = start(sim, TOWN);
    const reports = runTicks(sim, 120);
    expect(eventLog(reports).some((e) => e.type === 'movement.started')).toBe(true);
    expect(isDormant(sim.world, mob)).toBe(false);
    expect(dormantMobCount(sim.world)).toBe(0);
  });

  it('a mob with a player within the radius (AOI cells) stays awake and strolls', () => {
    const sim = newSim();
    const mob = start(sim, { x: HOME.x - 40, z: HOME.z });
    const reports = runTicks(sim, 120);
    expect(eventLog(reports).some((e) => e.type === 'movement.started')).toBe(true);
    expect(isDormant(sim.world, mob)).toBe(false);
  });

  it('a dormant aggressive mob wakes when a player walks close and engages it', () => {
    const sim = newSim({ aggroRange: 8 });
    const mob = start(sim, TOWN);
    runTicks(sim, 30);
    expect(isDormant(sim.world, mob)).toBe(true);
    const player = findPlayerEntity(sim.world, CHAR) as EntityId;
    // A GM-like move right next to the mob (no path): the next think within 2 s wakes and aggroes.
    sim.world.add(player, Position, { x: HOME.x + 5, z: HOME.z, heading: 0 });
    runTicks(sim, 21);
    expect(isDormant(sim.world, mob)).toBe(false);
    expect(sim.world.require(mob, Brain).state).toBe('engaged');
    expect(autoAttackTargetOf(sim.world, mob)).toBe(player);
  });

  it('a hit wakes a dormant mob at once and its next think is a regular one', () => {
    const sim = newSim();
    const mob = start(sim, TOWN);
    runTicks(sim, 30);
    expect(isDormant(sim.world, mob)).toBe(true);
    const player = findPlayerEntity(sim.world, CHAR) as EntityId;
    sim.world.add(player, Position, { x: HOME.x + 1.5, z: HOME.z, heading: 0 });
    applyDamage(contextOf(sim), mob, 5, player);
    expect(isDormant(sim.world, mob)).toBe(false);
    const brain = sim.world.require(mob, Brain);
    expect(brain.state).toBe('engaged');
    expect(brain.nextThinkMs - sim.clock.nowMs).toBeLessThanOrEqual(
      sim.content.balance.ai.think_interval_ms,
    );
  });

  it('a marching mob never sleeps', () => {
    const sim = newSim();
    const mob = start(sim, TOWN);
    setMarchGoal(contextOf(sim), mob, { x: HOME.x - 60, z: HOME.z });
    const reports = runTicks(sim, 40);
    expect(isDormant(sim.world, mob)).toBe(false);
    expect(eventLog(reports).some((e) => e.type === 'movement.started')).toBe(true);
  });

  it('a dormant mob never has an auto-attack target or a path (sim:run invariant)', () => {
    const sim = newSim();
    const mob = start(sim, TOWN);
    for (let i = 0; i < 200; i++) {
      sim.step();
      if (isDormant(sim.world, mob)) {
        expect(autoAttackTargetOf(sim.world, mob)).toBeNull();
        expect(isMoving(sim.world, mob)).toBe(false);
      }
    }
  });
});
