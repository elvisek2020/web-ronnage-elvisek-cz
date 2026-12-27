/**
 * M6.2 (docs/milestones/M6.2.md §6.2, ADR 0040): `discovery` scenarios on the world test fixture
 * (seed 42, ManualClock ticks of 100 ms). Never uses real game content.
 */
import { describe, expect, it } from 'vitest';
import type { Command, EntityId, Simulation } from '../../core';
import {
  contextOf,
  createTestSimulation,
  createWorldTestSimulation,
  eventLog,
  runTicks,
  spawnWorldPlayer,
  TEST_TIDE,
} from '../../testing';
import { Experience } from '../progression';
import { Position } from '../spatial';
import { applyDamage } from '../vitals';
import {
  addFind,
  Discoveries,
  DISCOVERY_COMMANDS,
  discoveriesOf,
  findsOf,
  hasDiscoveredWaystone,
} from './index';

const restore = (
  entity: number,
  waystones: string[],
  landmarks: string[],
  actor: EntityId | null = null,
): Command => ({
  type: DISCOVERY_COMMANDS.restore,
  actor,
  payload: { entity, waystones, landmarks },
});

function restoreResult(sim: Simulation, command: Command) {
  sim.enqueue(command);
  return sim.step().commands[0]?.result;
}

function moveTo(sim: Simulation, entity: EntityId, x: number, z: number): void {
  sim.world.add(entity, Position, { x, z, heading: 0 });
}

/** Steps until the next discovery scan ran (tick % 5 === 0) and returns the events. */
function scanOnce(sim: Simulation) {
  const reports = [sim.step()];
  while (sim.clock.tick % 5 !== 0) reports.push(sim.step());
  return eventLog(reports);
}

describe('discovery: components and restore', () => {
  it('a new player has empty stored discoveries; the query adds known_by_default stones', () => {
    const sim = createWorldTestSimulation();
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 20, z: 30 });
    expect(sim.world.require(hero, Discoveries)).toEqual({ waystones: [], landmarks: [] });
    expect(discoveriesOf(sim.world, sim.content, hero)).toEqual({
      waystones: ['home'],
      landmarks: [],
    });
    expect(hasDiscoveredWaystone(sim.world, sim.content, hero, 'home')).toBe(true);
    expect(hasDiscoveredWaystone(sim.world, sim.content, hero, 'east')).toBe(false);
  });

  it('restore merges known ids, drops unknown and default ids and emits nothing', () => {
    const sim = createWorldTestSimulation();
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 20, z: 30 });
    sim.enqueue(restore(hero, ['south', 'home', 'atlantis', 'south'], ['hidden', 'wilds', 'town']));
    const report = sim.step();
    expect(report.commands[0]?.result).toEqual({ ok: true });
    expect(report.events.filter((e) => e.type === 'discovery.found')).toEqual([]);
    expect(sim.world.require(hero, Discoveries)).toEqual({
      waystones: ['south'],
      landmarks: ['hidden'],
    });
    // A second restore never forgets (union).
    expect(restoreResult(sim, restore(hero, ['east'], ['view']))).toEqual({ ok: true });
    expect(discoveriesOf(sim.world, sim.content, hero)).toEqual({
      waystones: ['east', 'home', 'south'],
      landmarks: ['hidden', 'view'],
    });
  });

  it('restore refuses actors, bad payloads and non-players', () => {
    const sim = createWorldTestSimulation();
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 20, z: 30 });
    expect(restoreResult(sim, restore(hero, [], [], hero))).toEqual({
      ok: false,
      reason: 'forbidden',
    });
    sim.enqueue({ type: DISCOVERY_COMMANDS.restore, actor: null, payload: { entity: hero } });
    expect(sim.step().commands[0]?.result).toEqual({ ok: false, reason: 'invalid_payload' });
    expect(
      restoreResult(
        sim,
        restore(
          hero,
          Array.from({ length: 257 }, () => 'east'),
          [],
        ),
      ),
    ).toEqual({ ok: false, reason: 'invalid_payload' });
    expect(restoreResult(sim, restore(9999, ['east'], []))).toEqual({
      ok: false,
      reason: 'not_found',
    });
  });
});

describe('discovery: finds of the ebb (P1)', () => {
  const finds = { ids: ['boot', 'gull', 'spoon'], places: [{ x: 1, z: 1 }], shelf: { x: 1, z: 1 } };
  const make = () => {
    const { content, modules } = createWorldTestSimulation();
    const zones = Object.fromEntries(
      Object.entries(content.zones).map(([id, zone]) => [
        id,
        { ...zone, tide: { ...TEST_TIDE, finds } },
      ]),
    );
    return createTestSimulation({ modules, content: { ...content, zones } });
  };

  it('a character starts with none, finds each once, and it is no place', () => {
    const sim = make();
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 20, z: 30 });
    expect(findsOf(sim.world, hero)).toEqual({ ids: [], lastDay: '' });
    const found: unknown[] = [];
    sim.bus.on('discovery.found', (event) => found.push(event));
    expect(addFind(sim, hero, 'gull', '2026-12-26')).toBe(true);
    expect(addFind(sim, hero, 'gull', '2026-12-27')).toBe(false);
    expect(addFind(sim, hero, 'boot', '2026-12-25')).toBe(true);
    expect(findsOf(sim.world, hero)).toEqual({ ids: ['boot', 'gull'], lastDay: '2026-12-26' });
    expect(found).toEqual([
      { entity: hero, kind: 'find', id: 'gull', xp: 0, day: '2026-12-26' },
      { entity: hero, kind: 'find', id: 'boot', xp: 0, day: '2026-12-25' },
    ]);
    expect(sim.world.require(hero, Discoveries)).toEqual({ waystones: [], landmarks: [] });
  });

  it('restore joins the stored ones, forgets nothing, keeps the later day and drops unknown ids', () => {
    const sim = make();
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 20, z: 30 });
    addFind(sim, hero, 'gull', '2026-12-26');
    const command = restore(hero, [], []);
    Object.assign(command.payload as object, {
      finds: [
        { id: 'spoon', day: '2026-12-20' },
        { id: 'atlantis', day: '2027-01-01' },
      ],
    });
    expect(restoreResult(sim, command)).toEqual({ ok: true });
    expect(findsOf(sim.world, hero)).toEqual({ ids: ['gull', 'spoon'], lastDay: '2026-12-26' });
  });
});

describe('discovery: scan', () => {
  it('walking within 8 m of a stone discovers it once, at the scan interval only', () => {
    const sim = createWorldTestSimulation();
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 20, z: 30 });
    while (sim.clock.tick % 5 !== 4) sim.step();
    moveTo(sim, hero, 150 - 7.9, 20);
    // Tick % 5 === 0 now: the scan runs this tick.
    const events = eventLog([sim.step()]).filter((e) => e.type === 'discovery.found');
    expect(events.map((e) => e.payload)).toEqual([
      { entity: hero, kind: 'waystone', id: 'east', xp: 0 },
    ]);
    expect(scanOnce(sim).filter((e) => e.type === 'discovery.found')).toEqual([]);
    expect(hasDiscoveredWaystone(sim.world, sim.content, hero, 'east')).toBe(true);
  });

  it('does not scan between intervals and ignores stones farther than the radius', () => {
    const sim = createWorldTestSimulation();
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 20, z: 30 });
    while (sim.clock.tick % 5 !== 0) sim.step();
    moveTo(sim, hero, 150, 20);
    const between = eventLog(runTicks(sim, 4)).filter((e) => e.type === 'discovery.found');
    expect(between).toEqual([]);
    moveTo(sim, hero, 150 - 8.1, 20);
    expect(eventLog(runTicks(sim, 1)).filter((e) => e.type === 'discovery.found')).toEqual([]);
  });

  it('a character spawning at a known stone in a scan tick is not "re-discovering" it', () => {
    const sim = createWorldTestSimulation();
    while (sim.clock.tick % 5 !== 4) sim.step();
    // The spawn runs in a scan tick; the room queues the restore from player_entered (next tick).
    sim.enqueue({
      type: 'presence.spawn',
      actor: null,
      payload: {
        characterId: 'char-a',
        name: 'Poutnik',
        classId: 'class.test_wanderer',
        zoneId: 'zone.test_world',
        position: { x: 104, z: 104, heading: 0 },
      },
    });
    let hero: EntityId | null = null;
    sim.bus.on('presence.player_entered', ({ entity }) => {
      hero = entity;
      sim.enqueue(restore(entity, [], ['hidden']));
    });
    const events = eventLog(runTicks(sim, 10));
    expect(hero).not.toBeNull();
    expect(events.filter((e) => e.type === 'discovery.found')).toEqual([]);
    expect(events.filter((e) => e.type === 'progression.xp_gained')).toEqual([]);
  });

  it('the default stone is never reported or stored', () => {
    const sim = createWorldTestSimulation();
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 20, z: 22 });
    expect(scanOnce(sim).filter((e) => e.type === 'discovery.found')).toEqual([]);
    expect(sim.world.require(hero, Discoveries).waystones).toEqual([]);
  });

  it('overlapping discoverable areas are all found; XP is granted before discovery.found', () => {
    const sim = createWorldTestSimulation();
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 20, z: 30 });
    moveTo(sim, hero, 71, 71);
    const events = scanOnce(sim);
    const relevant = events.filter(
      (e) => e.type === 'discovery.found' || e.type === 'progression.xp_gained',
    );
    expect(relevant.map((e) => e.type)).toEqual([
      'progression.xp_gained',
      'discovery.found',
      'discovery.found',
    ]);
    expect(events.filter((e) => e.type === 'discovery.found').map((e) => e.payload)).toEqual([
      { entity: hero, kind: 'landmark', id: 'nook', xp: 20 },
      { entity: hero, kind: 'landmark', id: 'view', xp: 0 },
    ]);
    expect(sim.world.require(hero, Experience).xp).toBe(20);
    expect(discoveriesOf(sim.world, sim.content, hero).landmarks).toEqual(['nook', 'view']);
  });

  it('an unknown stored set (restore with unknown) pauses the scan until a complete restore', () => {
    const sim = createWorldTestSimulation();
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 20, z: 30 });
    expect(
      restoreResult(sim, {
        type: DISCOVERY_COMMANDS.restore,
        actor: null,
        payload: { entity: hero, waystones: [], landmarks: [], unknown: true },
      }),
    ).toEqual({ ok: true });
    moveTo(sim, hero, 71, 71);
    const paused = scanOnce(sim);
    expect(paused.filter((e) => e.type === 'discovery.found')).toEqual([]);
    expect(sim.world.require(hero, Experience).xp).toBe(0);
    // The retried load says `nook` was stored earlier: only `view` is new, no XP paid again.
    expect(restoreResult(sim, restore(hero, [], ['nook']))).toEqual({ ok: true });
    const resumed = scanOnce(sim);
    expect(resumed.filter((e) => e.type === 'discovery.found').map((e) => e.payload)).toEqual([
      { entity: hero, kind: 'landmark', id: 'view', xp: 0 },
    ]);
    expect(sim.world.require(hero, Experience).xp).toBe(0);
  });

  it('dead characters discover nothing', () => {
    const sim = createWorldTestSimulation();
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 20, z: 30 });
    applyDamage(contextOf(sim), hero, 10_000, null);
    moveTo(sim, hero, 105, 105);
    expect(scanOnce(sim).filter((e) => e.type === 'discovery.found')).toEqual([]);
  });

  it('without balance.world the scan is off', () => {
    const sim = createWorldTestSimulation({ world: null });
    const hero = spawnWorldPlayer(sim, 'char-a', { x: 20, z: 30 });
    moveTo(sim, hero, 105, 105);
    const events = eventLog(runTicks(sim, 10));
    expect(events.filter((e) => e.type === 'discovery.found')).toEqual([]);
    expect(sim.world.require(hero, Discoveries)).toEqual({ waystones: [], landmarks: [] });
  });

  it('is deterministic: two runs give the same event log', () => {
    const run = () => {
      const sim = createWorldTestSimulation();
      const hero = spawnWorldPlayer(sim, 'char-a', { x: 20, z: 30 });
      const log = [];
      for (const [x, z] of [
        [150, 22],
        [104, 104],
        [72, 72],
        [20, 148],
      ] as const) {
        moveTo(sim, hero, x, z);
        log.push(...scanOnce(sim).filter((e) => e.type === 'discovery.found'));
      }
      return log;
    };
    const first = run();
    expect(first).toHaveLength(5);
    expect(run()).toEqual(first);
  });
});
